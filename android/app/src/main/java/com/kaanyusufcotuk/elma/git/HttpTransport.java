package com.kaanyusufcotuk.elma.git;

import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;

/** Smart HTTP over HttpURLConnection; the Authorization header comes from {@link Auth}. */
public final class HttpTransport implements Transport {

    /** Gives the Authorization header for a URL, or null. Never logged. */
    public interface Auth {
        String headerFor(URL url);
    }

    private final Auth auth;

    public HttpTransport(Auth auth) {
        this.auth = auth;
    }

    @Override
    public InputStream advertisedRefs(String repoUrl) throws IOException {
        HttpURLConnection c = open(repoUrl + "/info/refs?service=git-upload-pack", "GET");
        return checked(c);
    }

    @Override
    public InputStream uploadPack(String repoUrl, byte[] request) throws IOException {
        HttpURLConnection c = open(repoUrl + "/git-upload-pack", "POST");
        c.setDoOutput(true);
        c.setRequestProperty("Content-Type", "application/x-git-upload-pack-request");
        c.setRequestProperty("Accept", "application/x-git-upload-pack-result");
        c.setFixedLengthStreamingMode(request.length);
        try (OutputStream out = c.getOutputStream()) {
            out.write(request);
        }
        return checked(c);
    }

    private HttpURLConnection open(String url, String method) throws IOException {
        URL u = java.net.URI.create(url).toURL();
        HttpURLConnection c = (HttpURLConnection) u.openConnection();
        c.setRequestMethod(method);
        // Never follow a redirect with the token attached.
        c.setInstanceFollowRedirects(false);
        c.setConnectTimeout(30000);
        c.setReadTimeout(120000);
        c.setRequestProperty("User-Agent", "git/2.0 (elma-app)");
        String header = auth == null ? null : auth.headerFor(u);
        if (header != null) c.setRequestProperty("Authorization", header);
        return c;
    }

    private static InputStream checked(HttpURLConnection c) throws IOException {
        int status;
        try {
            status = c.getResponseCode();
        } catch (java.net.SocketTimeoutException e) {
            throw new IOException("GitHub did not answer for 2 minutes. Check the connection (Wi-Fi) and try again.", e);
        }
        if (status == 401 || status == 403) {
            throw new IOException("GitHub refused the token (HTTP " + status + "). Check that it is valid and can read the repository.");
        }
        if (status == 404) {
            throw new IOException("Repository not found (HTTP 404). Check that the token has access to the repository.");
        }
        if (status != 200) throw new IOException("HTTP " + status + " from " + c.getURL().getHost());
        return c.getInputStream();
    }
}
