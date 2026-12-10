package com.kaanyusufcotuk.elma.git;

import java.io.IOException;
import java.io.InputStream;

/** The two requests of git's smart HTTP protocol. Tests run git itself behind it. */
public interface Transport {
    /** GET {repo}/info/refs?service=git-upload-pack */
    InputStream advertisedRefs(String repoUrl) throws IOException;

    /** POST {repo}/git-upload-pack */
    InputStream uploadPack(String repoUrl, byte[] request) throws IOException;
}
