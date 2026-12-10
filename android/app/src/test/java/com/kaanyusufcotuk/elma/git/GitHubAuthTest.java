package com.kaanyusufcotuk.elma.git;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;

import java.net.URI;
import java.net.URL;
import org.junit.Test;

public class GitHubAuthTest {

    private static URL url(String s) throws Exception {
        return URI.create(s).toURL();
    }

    @Test
    public void tokenGoesOnlyToGitHubOverHttps() throws Exception {
        assertEquals("Basic eC1hY2Nlc3MtdG9rZW46dA==", HttpToFile.gitHubAuth(url("https://github.com/o/r.git/info/refs"), "t"));
        assertEquals("Bearer t", HttpToFile.gitHubAuth(url("https://api.github.com/user"), "t"));
        assertNull(HttpToFile.gitHubAuth(url("http://github.com/o/r.git"), "t"));
        assertNull(HttpToFile.gitHubAuth(url("https://github.com.evil.example/o/r.git"), "t"));
        assertNull(HttpToFile.gitHubAuth(url("https://objects.githubusercontent.com/x"), "t"));
        assertNull(HttpToFile.gitHubAuth(url("https://github.com:8443/o/r.git"), "t"));
        assertNull(HttpToFile.gitHubAuth(url("https://github.com/o/r.git"), null));
    }
}
