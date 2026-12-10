package com.kaanyusufcotuk.elma.git;

import java.io.ByteArrayOutputStream;
import java.io.DataOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.List;

/**
 * Writes .git/index (version 2) for a fresh checkout. The stat fields are the
 * ones {@link VaultFiles#stat} reports to isomorphic-git (mtime as both times,
 * no inode, uid or gid), so its status sees every file as unchanged without
 * reading the ~150 MB of images back.
 */
public final class IndexWriter {

    public static final class Entry {
        final String path;
        final String oid;
        final int mode;

        public Entry(String path, String oid, int mode) {
            this.path = path;
            this.oid = oid;
            this.mode = mode;
        }
    }

    private IndexWriter() {}

    public static void write(File indexFile, File workdir, List<Entry> entries) throws IOException {
        List<Entry> sorted = new ArrayList<>(entries);
        sorted.sort((a, b) -> compareBytes(a.path.getBytes(StandardCharsets.UTF_8), b.path.getBytes(StandardCharsets.UTF_8)));

        ByteArrayOutputStream buf = new ByteArrayOutputStream();
        DataOutputStream out = new DataOutputStream(buf);
        out.writeBytes("DIRC");
        out.writeInt(2);
        out.writeInt(sorted.size());
        for (Entry e : sorted) {
            File f = new File(workdir, e.path);
            long ms = f.lastModified();
            int seconds = (int) (ms / 1000);
            int nanos = (int) ((ms % 1000) * 1000000);
            out.writeInt(seconds); // ctime
            out.writeInt(nanos);
            out.writeInt(seconds); // mtime
            out.writeInt(nanos);
            out.writeInt(0); // dev
            out.writeInt(0); // ino
            out.writeInt(e.mode);
            out.writeInt(0); // uid
            out.writeInt(0); // gid
            out.writeInt((int) f.length());
            for (int i = 0; i < 40; i += 2) out.writeByte(Integer.parseInt(e.oid.substring(i, i + 2), 16));
            byte[] name = e.path.getBytes(StandardCharsets.UTF_8);
            out.writeShort(Math.min(name.length, 0xfff));
            out.write(name);
            int len = 62 + name.length;
            int pad = 8 - (len % 8);
            for (int i = 0; i < pad; i++) out.writeByte(0);
        }
        out.flush();
        byte[] body = buf.toByteArray();
        MessageDigest md = GitObjects.sha1();
        byte[] sum = md.digest(body);
        File tmp = new File(indexFile.getPath() + ".tmp");
        try (FileOutputStream fo = new FileOutputStream(tmp)) {
            fo.write(body);
            fo.write(sum);
        }
        if (!tmp.renameTo(indexFile)) throw new IOException("Cannot write " + indexFile);
    }

    static int compareBytes(byte[] a, byte[] b) {
        int n = Math.min(a.length, b.length);
        for (int i = 0; i < n; i++) {
            int d = (a[i] & 0xff) - (b[i] & 0xff);
            if (d != 0) return d;
        }
        return a.length - b.length;
    }
}
