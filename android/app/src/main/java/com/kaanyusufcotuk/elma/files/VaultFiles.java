package com.kaanyusufcotuk.elma.files;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.OutputStream;

/**
 * The file operations isomorphic-git and the vault index need, confined to one
 * root directory (the app's private storage). Errors carry Node-style codes
 * (ENOENT, EEXIST, ENOTDIR, ENOTEMPTY, EISDIR) because isomorphic-git checks them.
 * Reading goes through the WebView's local file route instead, without base64.
 */
public final class VaultFiles {

    public static final class FsException extends IOException {
        private static final long serialVersionUID = 1L;
        public final String code;

        public FsException(String code, String message) {
            super(code + ": " + message);
            this.code = code;
        }
    }

    /** What stat reports; isomorphic-git's index stores these, see IndexWriter. */
    public static final class Stat {
        public final boolean directory;
        public final long size;
        public final long mtimeMs;

        Stat(boolean directory, long size, long mtimeMs) {
            this.directory = directory;
            this.size = size;
            this.mtimeMs = mtimeMs;
        }
    }

    private final File root;
    private final String rootPath;

    public VaultFiles(File root) throws IOException {
        this.root = root.getCanonicalFile();
        this.rootPath = this.root.getPath();
    }

    public File root() {
        return root;
    }

    /** Resolves a path relative to the root; refuses anything outside it. */
    public File resolve(String path) throws IOException {
        String p = path == null ? "" : path;
        while (p.startsWith("/")) p = p.substring(1);
        File f = p.isEmpty() ? root : new File(root, p);
        String canonical = f.getCanonicalPath();
        if (!canonical.equals(rootPath) && !canonical.startsWith(rootPath + File.separator)) {
            throw new FsException("EACCES", "outside the app's storage: " + path);
        }
        return f;
    }

    public Stat stat(String path) throws IOException {
        File f = resolve(path);
        if (!f.exists()) throw new FsException("ENOENT", path);
        return new Stat(f.isDirectory(), f.isDirectory() ? 0 : f.length(), f.lastModified());
    }

    public String[] readdir(String path) throws IOException {
        File f = resolve(path);
        if (!f.exists()) throw new FsException("ENOENT", path);
        if (!f.isDirectory()) throw new FsException("ENOTDIR", path);
        String[] names = f.list();
        return names == null ? new String[0] : names;
    }

    public void mkdir(String path) throws IOException {
        File f = resolve(path);
        if (f.exists()) throw new FsException("EEXIST", path);
        File parent = f.getParentFile();
        if (parent == null || !parent.isDirectory()) throw new FsException("ENOENT", path);
        if (!f.mkdir()) throw new FsException("EIO", "cannot create " + path);
    }

    public void rmdir(String path) throws IOException {
        File f = resolve(path);
        if (!f.exists()) throw new FsException("ENOENT", path);
        if (!f.isDirectory()) throw new FsException("ENOTDIR", path);
        String[] children = f.list();
        if (children != null && children.length > 0) throw new FsException("ENOTEMPTY", path);
        if (!f.delete()) throw new FsException("EIO", "cannot remove " + path);
    }

    public void unlink(String path) throws IOException {
        File f = resolve(path);
        if (!f.exists()) throw new FsException("ENOENT", path);
        if (f.isDirectory()) throw new FsException("EISDIR", path);
        if (!f.delete()) throw new FsException("EIO", "cannot remove " + path);
    }

    /** Deletes a file or a whole directory tree; no error if it is missing. */
    public void removeTree(String path) throws IOException {
        File f = resolve(path);
        if (f.equals(root)) throw new FsException("EACCES", "refusing to remove the storage root");
        deleteRecursively(f);
    }

    public void rename(String from, String to) throws IOException {
        File a = resolve(from);
        File b = resolve(to);
        if (!a.exists()) throw new FsException("ENOENT", from);
        if (b.exists()) throw new FsException("EEXIST", to);
        if (!a.renameTo(b)) throw new FsException("EIO", "cannot rename " + from);
    }

    /** Writes (or appends) bytes. The parent directory must exist, as in Node. */
    public void write(String path, byte[] data, boolean append) throws IOException {
        File f = resolve(path);
        File parent = f.getParentFile();
        if (parent == null || !parent.isDirectory()) throw new FsException("ENOENT", path);
        if (f.isDirectory()) throw new FsException("EISDIR", path);
        try (OutputStream out = new FileOutputStream(f, append)) {
            out.write(data);
        }
    }

    public static void deleteRecursively(File f) throws IOException {
        if (!f.exists()) return;
        if (f.isDirectory()) {
            File[] children = f.listFiles();
            if (children != null) for (File c : children) deleteRecursively(c);
        }
        if (!f.delete() && f.exists()) throw new IOException("Cannot delete " + f);
    }
}
