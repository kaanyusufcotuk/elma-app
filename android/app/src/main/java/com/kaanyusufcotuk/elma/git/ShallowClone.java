package com.kaanyusufcotuk.elma.git;

import java.io.BufferedInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;

/**
 * A depth-1 clone of one branch, streamed to disk: the pack is written to a
 * file as it arrives, exploded into loose objects, and the branch's tree is
 * written out with a matching index. The result is an ordinary git repository
 * that isomorphic-git (and git itself) take over for fetch, commit and push.
 */
public final class ShallowClone {

    public static final class Result {
        public final String head;
        public final List<String> shallow;
        public final int files;

        Result(String head, List<String> shallow, int files) {
            this.head = head;
            this.shallow = shallow;
            this.files = files;
        }
    }

    private final Transport transport;
    private final Progress progress;

    public ShallowClone(Transport transport, Progress progress) {
        this.transport = transport;
        this.progress = progress == null ? Progress.NONE : progress;
    }

    /**
     * Clones {@code branch} of {@code repoUrl} into {@code workdir}, which must
     * not exist yet. On failure the partial directory is left for the caller to delete.
     */
    public Result cloneInto(String repoUrl, String branch, File workdir) throws IOException {
        if (workdir.exists()) throw new IOException(workdir + " already exists");
        File gitdir = new File(workdir, ".git");
        File objectsDir = new File(gitdir, "objects");
        if (!new File(objectsDir, "pack").mkdirs()) throw new IOException("Cannot create " + gitdir);

        progress.update("connecting", 0, 0);
        String head = findBranch(repoUrl, branch);
        // GitHub now builds the pack; for the vault's images that can take a while, and its
        // own progress lines (band 2) say how far it is.
        progress.update("requesting", 0, 0);

        ByteArrayOutputStream req = new ByteArrayOutputStream();
        PktLine.write(req, "want " + head + " side-band-64k ofs-delta agent=elma-app\n");
        PktLine.write(req, "deepen 1\n");
        PktLine.flush(req);
        PktLine.write(req, "done\n");

        File pack = new File(objectsDir, "pack/incoming.pack");
        List<String> shallow = new ArrayList<>();
        try (InputStream in = new BufferedInputStream(transport.uploadPack(repoUrl, req.toByteArray()), 65536)) {
            readPack(in, pack, shallow);
        } catch (java.net.SocketTimeoutException e) {
            throw new IOException("GitHub sent nothing for 2 minutes. Check the connection (Wi-Fi) and try again.", e);
        }

        progress.update("unpacking", 0, 0);
        new PackExploder(new GitObjects(objectsDir), progress).explode(pack);
        if (!pack.delete()) throw new IOException("Cannot delete " + pack);

        GitObjects objects = new GitObjects(objectsDir);
        List<IndexWriter.Entry> entries = new ArrayList<>();
        String tree = treeOf(objects.read(head));
        checkout(objects, tree, "", workdir, entries);
        IndexWriter.write(new File(gitdir, "index"), workdir, entries);

        writeText(new File(gitdir, "HEAD"), "ref: refs/heads/" + branch + "\n");
        writeText(new File(gitdir, "refs/heads/" + branch), head + "\n");
        writeText(new File(gitdir, "refs/remotes/origin/" + branch), head + "\n");
        new File(gitdir, "refs/tags").mkdirs();
        StringBuilder sh = new StringBuilder();
        for (String s : shallow) sh.append(s).append('\n');
        writeText(new File(gitdir, "shallow"), sh.toString());
        writeText(new File(gitdir, "config"),
            "[core]\n" +
            "\trepositoryformatversion = 0\n" +
            "\tfilemode = false\n" +
            "\tbare = false\n" +
            "\tlogallrefupdates = true\n" +
            "\tsymlinks = false\n" +
            "[remote \"origin\"]\n" +
            "\turl = " + repoUrl + "\n" +
            "\tfetch = +refs/heads/" + branch + ":refs/remotes/origin/" + branch + "\n" +
            "[branch \"" + branch + "\"]\n" +
            "\tremote = origin\n" +
            "\tmerge = refs/heads/" + branch + "\n");
        return new Result(head, shallow, entries.size());
    }

    /** The upload-pack reply: shallow lines, NAK, then the side-band stream (pack on band 1, progress on 2, errors on 3). */
    private void readPack(InputStream in, File pack, List<String> shallow) throws IOException {
        while (true) {
            byte[] pkt = PktLine.read(in);
            if (pkt == null) throw new IOException("The server closed the connection before sending the vault");
            if (pkt == PktLine.FLUSH) continue;
            String line = PktLine.text(pkt);
            if (line.startsWith("shallow ")) shallow.add(line.substring(8).trim());
            else if (line.startsWith("unshallow ")) continue;
            else if (line.startsWith("NAK") || line.startsWith("ACK")) break;
            else if (line.startsWith("ERR ")) throw new IOException("GitHub: " + line.substring(4));
            else throw new IOException("Unexpected reply from the server: " + line);
        }
        long received = 0;
        try (OutputStream out = new FileOutputStream(pack)) {
            while (true) {
                byte[] pkt = PktLine.read(in);
                if (pkt == null || pkt == PktLine.FLUSH) break;
                if (pkt.length == 0) continue;
                int band = pkt[0];
                if (band == 1) {
                    out.write(pkt, 1, pkt.length - 1);
                    received += pkt.length - 1;
                    progress.update("downloading", received, 0);
                } else if (band == 2) {
                    String text = new String(pkt, 1, pkt.length - 1, StandardCharsets.UTF_8);
                    // Progress lines end with \r while they update and \n when done.
                    for (String line : text.split("[\r\n]+")) {
                        if (!line.trim().isEmpty()) progress.message(line.trim());
                    }
                } else if (band == 3) {
                    throw new IOException("GitHub: " + new String(pkt, 1, pkt.length - 1, StandardCharsets.UTF_8).trim());
                }
            }
        }
    }

    private String findBranch(String repoUrl, String branch) throws IOException {
        String want = "refs/heads/" + branch;
        try (InputStream in = new BufferedInputStream(transport.advertisedRefs(repoUrl))) {
            byte[] pkt;
            while ((pkt = PktLine.read(in)) != null) {
                if (pkt == PktLine.FLUSH) continue;
                String line = PktLine.text(pkt);
                int nul = line.indexOf('\0');
                if (nul >= 0) line = line.substring(0, nul);
                if (line.startsWith("#")) continue;
                if (line.startsWith("ERR ")) throw new IOException("GitHub: " + line.substring(4));
                String[] parts = line.split(" ", 2);
                if (parts.length == 2 && parts[1].equals(want) && parts[0].length() == 40) return parts[0];
            }
        }
        throw new IOException("The repository has no branch " + branch);
    }

    private static String treeOf(GitObjects.Obj commit) throws IOException {
        if (!"commit".equals(commit.type)) throw new IOException("Branch does not point to a commit");
        String text = new String(commit.content, StandardCharsets.UTF_8);
        if (!text.startsWith("tree ")) throw new IOException("Corrupt commit");
        return text.substring(5, 45);
    }

    private void checkout(GitObjects objects, String treeOid, String prefix, File workdir, List<IndexWriter.Entry> entries)
        throws IOException {
        byte[] t = objects.read(treeOid).content;
        int i = 0;
        while (i < t.length) {
            int space = GitObjects.indexOf(t, (byte) ' ', i);
            int nul = GitObjects.indexOf(t, (byte) 0, space);
            int mode = Integer.parseInt(new String(t, i, space - i, StandardCharsets.US_ASCII), 8);
            String name = new String(t, space + 1, nul - space - 1, StandardCharsets.UTF_8);
            String oid = GitObjects.hex(t, nul + 1, 20);
            i = nul + 21;
            if (name.isEmpty() || name.equals(".") || name.equals("..") || name.equals(".git") || name.contains("/")) {
                throw new IOException("Unsafe path in tree: " + name);
            }
            String path = prefix + name;
            if (mode == 040000) {
                checkout(objects, oid, path + "/", workdir, entries);
            } else if (mode == 0160000) {
                continue; // submodule: not part of the vault
            } else {
                File f = new File(workdir, path);
                File dir = f.getParentFile();
                if (!dir.isDirectory() && !dir.mkdirs()) throw new IOException("Cannot create " + dir);
                // Symlinks (120000) are written as files holding the target, as git does with symlinks = false.
                try (OutputStream out = new FileOutputStream(f)) {
                    out.write(objects.read(oid).content);
                }
                entries.add(new IndexWriter.Entry(path, oid, mode));
                progress.update("writing", entries.size(), 0);
            }
        }
    }

    static void writeText(File f, String text) throws IOException {
        File dir = f.getParentFile();
        if (!dir.isDirectory() && !dir.mkdirs()) throw new IOException("Cannot create " + dir);
        try (OutputStream out = new FileOutputStream(f)) {
            out.write(text.getBytes(StandardCharsets.UTF_8));
        }
    }
}
