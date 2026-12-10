package com.kaanyusufcotuk.elma.git;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.zip.Deflater;
import java.util.zip.DeflaterOutputStream;
import java.util.zip.InflaterInputStream;

/**
 * Loose git objects: zlib("<type> <size>\0" + content) at objects/ab/cdef….
 * Pure Java (no Android API), so it is tested on the JVM.
 */
public final class GitObjects {

    public static final String[] TYPE_NAMES = { null, "commit", "tree", "blob", "tag" };

    /** An object read back: its type name and content. */
    public static final class Obj {
        public final String type;
        public final byte[] content;

        Obj(String type, byte[] content) {
            this.type = type;
            this.content = content;
        }
    }

    private final File objectsDir;

    public GitObjects(File objectsDir) {
        this.objectsDir = objectsDir;
    }

    public static MessageDigest sha1() {
        try {
            return MessageDigest.getInstance("SHA-1");
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }

    public static byte[] header(String type, long size) {
        return (type + " " + size + "\0").getBytes(StandardCharsets.US_ASCII);
    }

    public static String hashOf(String type, byte[] content) {
        MessageDigest md = sha1();
        md.update(header(type, content.length));
        md.update(content);
        return hex(md.digest());
    }

    public static String hex(byte[] bytes) {
        StringBuilder sb = new StringBuilder(bytes.length * 2);
        for (byte b : bytes) {
            sb.append(Character.forDigit((b >> 4) & 15, 16)).append(Character.forDigit(b & 15, 16));
        }
        return sb.toString();
    }

    public static String hex(byte[] bytes, int offset, int length) {
        byte[] part = new byte[length];
        System.arraycopy(bytes, offset, part, 0, length);
        return hex(part);
    }

    public File fileOf(String oid) {
        return new File(new File(objectsDir, oid.substring(0, 2)), oid.substring(2));
    }

    public boolean has(String oid) {
        return fileOf(oid).isFile();
    }

    /** Writes the object unless it already exists; returns its id. */
    public String write(String type, byte[] content) throws IOException {
        String oid = hashOf(type, content);
        File target = fileOf(oid);
        if (target.isFile()) return oid;
        File dir = target.getParentFile();
        if (!dir.isDirectory() && !dir.mkdirs()) throw new IOException("Cannot create " + dir);
        File tmp = new File(dir, "tmp_" + target.getName());
        // Level 1: the vault's bulk is PNG data, which does not compress further.
        Deflater deflater = new Deflater(1);
        try (OutputStream out = new DeflaterOutputStream(new FileOutputStream(tmp), deflater, 65536)) {
            out.write(header(type, content.length));
            out.write(content);
        } finally {
            deflater.end();
        }
        if (!tmp.renameTo(target)) {
            tmp.delete();
            if (!target.isFile()) throw new IOException("Cannot write object " + oid);
        }
        return oid;
    }

    public Obj read(String oid) throws IOException {
        File f = fileOf(oid);
        if (!f.isFile()) throw new IOException("Missing object " + oid);
        byte[] raw;
        try (InputStream in = new InflaterInputStream(new FileInputStream(f), new java.util.zip.Inflater(), 65536)) {
            raw = readAll(in);
        }
        int space = indexOf(raw, (byte) ' ', 0);
        int nul = indexOf(raw, (byte) 0, space);
        if (space < 0 || nul < 0) throw new IOException("Corrupt object " + oid);
        String type = new String(raw, 0, space, StandardCharsets.US_ASCII);
        byte[] content = new byte[raw.length - nul - 1];
        System.arraycopy(raw, nul + 1, content, 0, content.length);
        return new Obj(type, content);
    }

    static int indexOf(byte[] a, byte b, int from) {
        for (int i = from; i < a.length; i++) if (a[i] == b) return i;
        return -1;
    }

    static byte[] readAll(InputStream in) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] buf = new byte[65536];
        int n;
        while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
        return out.toByteArray();
    }
}
