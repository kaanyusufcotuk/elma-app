package com.kaanyusufcotuk.elma.git;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

import java.io.ByteArrayInputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.Random;
import org.junit.Before;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

/**
 * Clones from git's own upload-pack (the program behind GitHub's smart HTTP),
 * then lets git check the result. Needs the git command line (present on CI runners).
 */
public class ShallowCloneTest {

    @Rule
    public TemporaryFolder tmp = new TemporaryFolder();

    private File remote;

    /** Speaks smart HTTP's two requests by running git upload-pack --stateless-rpc. */
    private final Transport gitTransport = new Transport() {
        @Override
        public InputStream advertisedRefs(String repoUrl) throws IOException {
            byte[] refs = run(null, "git", "upload-pack", "--stateless-rpc", "--advertise-refs", repoUrl);
            byte[] head = "001e# service=git-upload-pack\n0000".getBytes(StandardCharsets.US_ASCII);
            byte[] all = new byte[head.length + refs.length];
            System.arraycopy(head, 0, all, 0, head.length);
            System.arraycopy(refs, 0, all, head.length, refs.length);
            return new ByteArrayInputStream(all);
        }

        @Override
        public InputStream uploadPack(String repoUrl, byte[] request) throws IOException {
            return new ByteArrayInputStream(run(request, "git", "upload-pack", "--stateless-rpc", repoUrl));
        }
    };

    static byte[] run(byte[] input, String... cmd) throws IOException {
        Process p = new ProcessBuilder(cmd).redirectError(ProcessBuilder.Redirect.INHERIT).start();
        if (input != null) {
            try (OutputStream o = p.getOutputStream()) {
                o.write(input);
            }
        } else {
            p.getOutputStream().close();
        }
        byte[] out = p.getInputStream().readAllBytes();
        try {
            if (p.waitFor() != 0) throw new IOException("Command failed: " + String.join(" ", cmd));
        } catch (InterruptedException e) {
            throw new IOException(e);
        }
        return out;
    }

    static String git(File dir, String... args) throws IOException {
        String[] cmd = new String[args.length + 5];
        cmd[0] = "git";
        cmd[1] = "-C";
        cmd[2] = dir.getPath();
        cmd[3] = "-c";
        cmd[4] = "user.name=Test";
        System.arraycopy(args, 0, cmd, 5, args.length);
        String[] withEmail = new String[cmd.length + 2];
        System.arraycopy(cmd, 0, withEmail, 0, 5);
        withEmail[5] = "-c";
        withEmail[6] = "user.email=test@example.com";
        System.arraycopy(cmd, 5, withEmail, 7, args.length);
        return new String(run(null, withEmail), StandardCharsets.UTF_8).trim();
    }

    static void writeFile(File f, byte[] data) throws IOException {
        f.getParentFile().mkdirs();
        try (OutputStream o = new FileOutputStream(f)) {
            o.write(data);
        }
    }

    @Before
    public void makeRemote() throws IOException {
        File src = tmp.newFolder("src");
        git(src, "init", "-q", "-b", "main");
        Random r = new Random(1);
        byte[] image = new byte[3_000_000];
        r.nextBytes(image);
        writeFile(new File(src, "Maps/monsplana/map.png"), image);
        writeFile(new File(src, "Canon/People/Clara.md"), "---\ntype: person\n---\nClara, of [[Ferranido]].\n".getBytes(StandardCharsets.UTF_8));
        writeFile(new File(src, "Canon/People/Gülsüm Ç.md"), "Unicode name.\n".getBytes(StandardCharsets.UTF_8));
        writeFile(new File(src, "Questions/empty.md"), new byte[0]);
        StringBuilder big = new StringBuilder();
        for (int i = 0; i < 2000; i++) big.append("Line ").append(i).append(" of a long note.\n");
        writeFile(new File(src, "Canon/Long.md"), big.toString().getBytes(StandardCharsets.UTF_8));
        git(src, "add", "-A");
        git(src, "commit", "-q", "-m", "first");
        // A second commit with small edits, so the pack holds deltas against older history.
        writeFile(new File(src, "Canon/Long.md"), (big + "One more line.\n").getBytes(StandardCharsets.UTF_8));
        writeFile(new File(src, "Canon/People/Clara.md"), "---\ntype: person\n---\nClara, of [[Ferranido]]. Edited.\n".getBytes(StandardCharsets.UTF_8));
        git(src, "commit", "-q", "-am", "second");
        remote = new File(tmp.getRoot(), "remote.git");
        run(null, "git", "clone", "-q", "--bare", src.getPath(), remote.getPath());
        git(remote, "repack", "-adf", "--depth=50");
    }

    @Test
    public void clonesAShallowBranchThatGitAccepts() throws IOException {
        File work = new File(tmp.getRoot(), "vault");
        ShallowClone.Result result = new ShallowClone(gitTransport, null).cloneInto(remote.getPath(), "main", work);

        assertEquals(git(remote, "rev-parse", "main"), result.head);
        assertEquals(5, result.files);
        assertEquals(1, result.shallow.size());
        assertTrue(new File(work, "Canon/People/Gülsüm Ç.md").isFile());
        assertEquals(0, new File(work, "Questions/empty.md").length());
        assertTrue(Files.readString(new File(work, "Canon/Long.md").toPath()).endsWith("One more line.\n"));
        File[] packs = new File(work, ".git/objects/pack").listFiles();
        assertEquals("no pack is left after exploding", 0, packs == null ? 0 : packs.length);

        git(work, "fsck", "--strict", "--no-dangling");
        assertEquals("", git(work, "status", "--porcelain"));
        assertEquals("main", git(work, "rev-parse", "--abbrev-ref", "HEAD"));
        assertEquals(result.head, git(work, "rev-parse", "origin/main"));
        assertEquals("1", git(work, "rev-list", "--count", "HEAD"));
        assertEquals("origin/main", git(work, "rev-parse", "--abbrev-ref", "main@{u}"));
    }

    @Test
    public void passesOnTheServersProgressAndNamesEachStep() throws IOException {
        java.util.List<String> phases = new java.util.ArrayList<>();
        java.util.List<String> messages = new java.util.ArrayList<>();
        Progress p = new Progress() {
            @Override
            public void update(String phase, long done, long total) {
                if (phases.isEmpty() || !phases.get(phases.size() - 1).equals(phase)) phases.add(phase);
            }

            @Override
            public void message(String text) {
                messages.add(text);
            }
        };
        new ShallowClone(gitTransport, p).cloneInto(remote.getPath(), "main", new File(tmp.getRoot(), "vault"));
        assertEquals(java.util.List.of("connecting", "requesting", "downloading", "unpacking", "writing"), phases);
        assertTrue(String.join("|", messages), messages.stream().anyMatch(m -> m.startsWith("Enumerating objects") || m.startsWith("Counting objects")));
    }

    @Test
    public void explodesAFetchedPackWithDeltas() throws IOException {
        File work = new File(tmp.getRoot(), "full");
        run(null, "git", "clone", "-q", remote.getPath(), work.getPath());
        File gitdir = new File(work, ".git");
        String before = git(work, "count-objects", "-v");
        assertTrue(before.contains("in-pack: "));
        assertEquals(1, PackExploder.explodeAll(gitdir, null));
        git(work, "fsck", "--strict", "--no-dangling");
        assertEquals("2", git(work, "rev-list", "--count", "HEAD"));
        assertTrue(git(work, "count-objects", "-v").contains("in-pack: 0"));
    }

    @Test
    public void indexStatsMatchWhatStatReports() throws IOException {
        File work = new File(tmp.getRoot(), "vault");
        new ShallowClone(gitTransport, null).cloneInto(remote.getPath(), "main", work);
        byte[] index = Files.readAllBytes(new File(work, ".git/index").toPath());
        // First entry: mtime seconds at offset 12 + 8, size at 12 + 36.
        int mtime = java.nio.ByteBuffer.wrap(index, 20, 4).getInt();
        int size = java.nio.ByteBuffer.wrap(index, 48, 4).getInt();
        File first = new File(work, "Canon/Long.md");
        assertEquals(first.lastModified() / 1000, mtime);
        assertEquals(first.length(), size);
    }
}
