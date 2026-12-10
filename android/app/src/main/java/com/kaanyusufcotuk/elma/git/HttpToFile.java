package com.kaanyusufcotuk.elma.git;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.Base64;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * One HTTP request whose response body is streamed into a file, so a git pack
 * never crosses the WebView bridge as a string; the web layer reads the file
 * through the WebView's local file route. Used by isomorphic-git's fetch and
 * push and by GitHub API calls.
 */
public final class HttpToFile {

    public static final class Response {
        public final String url;
        public final int status;
        public final String statusText;
        public final Map<String, String> headers;

        Response(String url, int status, String statusText, Map<String, String> headers) {
            this.url = url;
            this.status = status;
            this.statusText = statusText;
            this.headers = headers;
        }
    }

    private HttpToFile() {}

    /**
     * The Authorization header the app adds itself for GitHub, from the token in
     * the Keystore: git over HTTPS takes Basic with x-access-token, the REST API
     * takes Bearer. No other host ever receives the token.
     */
    public static String gitHubAuth(URL url, String token) {
        if (token == null || token.isEmpty() || !"https".equals(url.getProtocol())) return null;
        if (url.getPort() != -1 && url.getPort() != 443) return null;
        String host = url.getHost().toLowerCase(java.util.Locale.ROOT);
        if (host.equals("github.com")) {
            String basic = Base64.getEncoder().encodeToString(("x-access-token:" + token).getBytes(StandardCharsets.UTF_8));
            return "Basic " + basic;
        }
        if (host.equals("api.github.com")) return "Bearer " + token;
        return null;
    }

    public static Response request(
        String url,
        String method,
        Map<String, String> headers,
        byte[] body,
        HttpTransport.Auth auth,
        File out,
        Progress progress
    ) throws IOException {
        URL u = java.net.URI.create(url).toURL();
        HttpURLConnection c;
        int redirects = 0;
        while (true) {
            String scheme = u.getProtocol();
            if (!"https".equals(scheme) && !"http".equals(scheme)) throw new IOException("Unsupported URL " + u);
            c = (HttpURLConnection) u.openConnection();
            // Redirects are followed here, so the token is re-checked for each host.
            c.setInstanceFollowRedirects(false);
            c.setRequestMethod(method);
            c.setConnectTimeout(30000);
            c.setReadTimeout(120000);
            c.setUseCaches(false);
            if (headers != null) {
                for (Map.Entry<String, String> h : headers.entrySet()) {
                    // The web layer never sets credentials; only the native side does.
                    if (h.getKey().equalsIgnoreCase("authorization")) continue;
                    c.setRequestProperty(h.getKey(), h.getValue());
                }
            }
            String authorization = auth == null ? null : auth.headerFor(u);
            if (authorization != null) c.setRequestProperty("Authorization", authorization);
            if (body != null && body.length > 0) {
                c.setDoOutput(true);
                c.setFixedLengthStreamingMode(body.length);
                try (OutputStream o = c.getOutputStream()) {
                    o.write(body);
                }
            }
            int code = c.getResponseCode();
            String location = c.getHeaderField("Location");
            boolean redirect = code == 301 || code == 302 || code == 303 || code == 307 || code == 308;
            if (!redirect || location == null || redirects >= 5) break;
            if (!(method.equals("GET") || method.equals("HEAD"))) break;
            c.disconnect();
            u = java.net.URI.create(u.toString()).resolve(location).toURL();
            redirects++;
        }
        int status = c.getResponseCode();
        Map<String, String> outHeaders = new LinkedHashMap<>();
        for (Map.Entry<String, List<String>> e : c.getHeaderFields().entrySet()) {
            if (e.getKey() == null) continue;
            outHeaders.put(e.getKey().toLowerCase(java.util.Locale.ROOT), String.join(", ", e.getValue()));
        }
        InputStream in = status >= 400 ? c.getErrorStream() : c.getInputStream();
        try (OutputStream o = new FileOutputStream(out)) {
            if (in != null) {
                byte[] buf = new byte[65536];
                long total = 0;
                int n;
                while ((n = in.read(buf)) > 0) {
                    o.write(buf, 0, n);
                    total += n;
                    if (progress != null) progress.update("downloading", total, c.getContentLengthLong());
                }
                in.close();
            }
        }
        String text = c.getResponseMessage();
        return new Response(c.getURL().toString(), status, text == null ? "" : text, outHeaders);
    }
}
