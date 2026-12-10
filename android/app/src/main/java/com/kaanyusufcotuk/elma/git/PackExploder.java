package com.kaanyusufcotuk.elma.git;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.IOException;
import java.io.RandomAccessFile;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.Iterator;
import java.util.List;
import java.util.Map;
import java.util.zip.DataFormatException;
import java.util.zip.Inflater;

/**
 * Turns a git packfile into loose objects, one object in memory at a time.
 *
 * isomorphic-git reads a whole pack into memory whenever it needs one object
 * from it; with the vault's ~150 MB of map images that is several hundred MB
 * in the WebView. Loose objects let it read only the object it needs.
 */
public final class PackExploder {

    private static final int OFS_DELTA = 6;
    private static final int REF_DELTA = 7;

    private final GitObjects objects;
    private final Progress progress;

    public PackExploder(GitObjects objects, Progress progress) {
        this.objects = objects;
        this.progress = progress == null ? Progress.NONE : progress;
    }

    private static final class Pending {
        final long offset;
        final long dataStart;
        final int size;
        final long baseOffset; // OFS_DELTA, else -1
        final String baseOid; // REF_DELTA, else null

        Pending(long offset, long dataStart, int size, long baseOffset, String baseOid) {
            this.offset = offset;
            this.dataStart = dataStart;
            this.size = size;
            this.baseOffset = baseOffset;
            this.baseOid = baseOid;
        }
    }

    /** Explodes the pack; returns the number of objects written or found. */
    public int explode(File pack) throws IOException {
        try (RandomAccessFile raf = new RandomAccessFile(pack, "r")) {
            verifyTrailer(raf);
            byte[] head = new byte[12];
            raf.seek(0);
            raf.readFully(head);
            if (head[0] != 'P' || head[1] != 'A' || head[2] != 'C' || head[3] != 'K') throw new IOException("Not a packfile");
            int version = readInt(head, 4);
            if (version != 2 && version != 3) throw new IOException("Unsupported pack version " + version);
            int count = readInt(head, 8);

            Map<Long, String> oidAt = new HashMap<>();
            Map<Long, String> typeAt = new HashMap<>();
            List<Pending> pending = new ArrayList<>();
            long pos = 12;
            byte[] hdr = new byte[64];
            for (int i = 0; i < count; i++) {
                raf.seek(pos);
                int n = raf.read(hdr);
                int p = 0;
                int c = hdr[p++] & 0xff;
                int type = (c >> 4) & 7;
                long size = c & 15;
                int shift = 4;
                while ((c & 0x80) != 0) {
                    c = hdr[p++] & 0xff;
                    size |= (long) (c & 0x7f) << shift;
                    shift += 7;
                }
                if (size > Integer.MAX_VALUE) throw new IOException("Object too large");
                long baseOffset = -1;
                String baseOid = null;
                if (type == OFS_DELTA) {
                    c = hdr[p++] & 0xff;
                    long off = c & 0x7f;
                    while ((c & 0x80) != 0) {
                        off += 1;
                        c = hdr[p++] & 0xff;
                        off = (off << 7) + (c & 0x7f);
                    }
                    baseOffset = pos - off;
                } else if (type == REF_DELTA) {
                    baseOid = GitObjects.hex(hdr, p, 20);
                    p += 20;
                }
                if (p > n) throw new IOException("Truncated pack");
                long dataStart = pos + p;
                Inflated inf = inflate(raf, dataStart, (int) size);
                if (type >= 1 && type <= 4) {
                    String typeName = GitObjects.TYPE_NAMES[type];
                    oidAt.put(pos, objects.write(typeName, inf.data));
                    typeAt.put(pos, typeName);
                } else if (type == OFS_DELTA || type == REF_DELTA) {
                    pending.add(new Pending(pos, dataStart, (int) size, baseOffset, baseOid));
                } else {
                    throw new IOException("Unknown object type " + type);
                }
                pos = dataStart + inf.consumed;
                progress.update("unpacking", i + 1, count);
            }

            // Deltas: resolve those whose base is known, until none is left.
            boolean moved = true;
            while (!pending.isEmpty() && moved) {
                moved = false;
                for (Iterator<Pending> it = pending.iterator(); it.hasNext();) {
                    Pending d = it.next();
                    String baseOid = d.baseOid != null ? d.baseOid : oidAt.get(d.baseOffset);
                    if (baseOid == null || !objects.has(baseOid)) continue;
                    GitObjects.Obj base = objects.read(baseOid);
                    byte[] delta = inflate(raf, d.dataStart, d.size).data;
                    byte[] result = applyDelta(base.content, delta);
                    oidAt.put(d.offset, objects.write(base.type, result));
                    typeAt.put(d.offset, base.type);
                    it.remove();
                    moved = true;
                }
            }
            if (!pending.isEmpty()) throw new IOException(pending.size() + " deltas have no base in the pack");
            return count;
        }
    }

    /**
     * Explodes every pack under gitdir/objects/pack (as left by a fetch) and
     * deletes it with its index. Returns the number of packs exploded.
     */
    public static int explodeAll(File gitdir, Progress progress) throws IOException {
        File packDir = new File(gitdir, "objects/pack");
        File[] packs = packDir.listFiles((d, name) -> name.endsWith(".pack"));
        if (packs == null) return 0;
        PackExploder exploder = new PackExploder(new GitObjects(new File(gitdir, "objects")), progress);
        for (File pack : packs) {
            exploder.explode(pack);
            String base = pack.getName().substring(0, pack.getName().length() - ".pack".length());
            File[] companions = packDir.listFiles((d, name) -> name.startsWith(base + "."));
            if (companions != null) {
                // The .pack last: while it exists, its objects are still reachable.
                for (File f : companions) if (!f.equals(pack) && !f.delete()) throw new IOException("Cannot delete " + f);
            }
            if (!pack.delete()) throw new IOException("Cannot delete " + pack);
        }
        return packs.length;
    }

    private static void verifyTrailer(RandomAccessFile raf) throws IOException {
        long len = raf.length();
        if (len < 32) throw new IOException("Pack too short");
        MessageDigest md = GitObjects.sha1();
        byte[] buf = new byte[1 << 16];
        raf.seek(0);
        long left = len - 20;
        while (left > 0) {
            int n = raf.read(buf, 0, (int) Math.min(buf.length, left));
            if (n < 0) throw new IOException("Truncated pack");
            md.update(buf, 0, n);
            left -= n;
        }
        byte[] trailer = new byte[20];
        raf.readFully(trailer);
        if (!MessageDigest.isEqual(md.digest(), trailer)) throw new IOException("Pack checksum mismatch");
    }

    private static final class Inflated {
        final byte[] data;
        final long consumed;

        Inflated(byte[] data, long consumed) {
            this.data = data;
            this.consumed = consumed;
        }
    }

    private static Inflated inflate(RandomAccessFile raf, long start, int size) throws IOException {
        Inflater inflater = new Inflater();
        try {
            byte[] out = new byte[size];
            byte[] in = new byte[Math.min(Math.max(size + 64, 4096), 1 << 16)];
            int produced = 0;
            long readPos = start;
            raf.seek(start);
            while (!inflater.finished()) {
                if (inflater.needsInput()) {
                    int n = raf.read(in);
                    if (n <= 0) throw new IOException("Truncated object at " + start);
                    readPos += n;
                    inflater.setInput(in, 0, n);
                }
                try {
                    int k = inflater.inflate(out, produced, size - produced);
                    produced += k;
                    if (k == 0 && inflater.needsDictionary()) throw new IOException("Unexpected zlib dictionary");
                    if (k == 0 && produced == size && !inflater.finished() && !inflater.needsInput()) {
                        // The stream may still hold its end marker: inflate into a scratch byte.
                        byte[] scratch = new byte[1];
                        if (inflater.inflate(scratch) != 0) throw new IOException("Object larger than declared");
                    }
                } catch (DataFormatException e) {
                    throw new IOException("Corrupt object at " + start, e);
                }
            }
            if (produced != size) throw new IOException("Object size mismatch at " + start);
            return new Inflated(out, inflater.getBytesRead());
        } finally {
            inflater.end();
        }
    }

    static byte[] applyDelta(byte[] base, byte[] delta) throws IOException {
        int[] p = { 0 };
        long srcSize = varint(delta, p);
        long dstSize = varint(delta, p);
        if (srcSize != base.length) throw new IOException("Delta base size mismatch");
        ByteArrayOutputStream out = new ByteArrayOutputStream((int) dstSize);
        int i = p[0];
        while (i < delta.length) {
            int op = delta[i++] & 0xff;
            if ((op & 0x80) != 0) {
                long off = 0;
                long len = 0;
                for (int b = 0; b < 4; b++) if ((op & (1 << b)) != 0) off |= (long) (delta[i++] & 0xff) << (8 * b);
                for (int b = 0; b < 3; b++) if ((op & (0x10 << b)) != 0) len |= (long) (delta[i++] & 0xff) << (8 * b);
                if (len == 0) len = 0x10000;
                if (off + len > base.length) throw new IOException("Delta copy out of range");
                out.write(base, (int) off, (int) len);
            } else if (op != 0) {
                out.write(delta, i, op);
                i += op;
            } else {
                throw new IOException("Invalid delta opcode 0");
            }
        }
        if (out.size() != dstSize) throw new IOException("Delta result size mismatch");
        return out.toByteArray();
    }

    private static long varint(byte[] a, int[] p) {
        long v = 0;
        int shift = 0;
        int c;
        do {
            c = a[p[0]++] & 0xff;
            v |= (long) (c & 0x7f) << shift;
            shift += 7;
        } while ((c & 0x80) != 0);
        return v;
    }

    private static int readInt(byte[] a, int o) {
        return ((a[o] & 0xff) << 24) | ((a[o + 1] & 0xff) << 16) | ((a[o + 2] & 0xff) << 8) | (a[o + 3] & 0xff);
    }
}
