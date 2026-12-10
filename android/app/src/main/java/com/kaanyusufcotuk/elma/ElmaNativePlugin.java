package com.kaanyusufcotuk.elma;

import android.content.Intent;
import android.util.Base64;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.kaanyusufcotuk.elma.files.VaultFiles;
import com.kaanyusufcotuk.elma.git.HttpToFile;
import com.kaanyusufcotuk.elma.git.HttpTransport;
import com.kaanyusufcotuk.elma.git.PackExploder;
import com.kaanyusufcotuk.elma.git.Progress;
import com.kaanyusufcotuk.elma.git.ShallowClone;
import java.io.File;
import java.io.IOException;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * The app's native side: file operations in private storage, HTTP whose
 * responses go to files, the streamed shallow clone, and the GitHub token
 * in the Android Keystore. All paths are relative to the app's files directory.
 */
@CapacitorPlugin(name = "ElmaNative")
public class ElmaNativePlugin extends Plugin {

    private static final String HTTP_TMP = "tmp-http";

    private VaultFiles files;
    private TokenStore tokens;
    /** Network and clone work, off the thread that serves the quick file calls. */
    private final ExecutorService work = Executors.newFixedThreadPool(2);

    @Override
    public void load() {
        try {
            files = new VaultFiles(getContext().getFilesDir());
            VaultFiles.deleteRecursively(new File(files.root(), HTTP_TMP));
        } catch (IOException e) {
            throw new IllegalStateException(e);
        }
        tokens = new TokenStore(getContext());
    }

    private final HttpTransport.Auth auth = url -> HttpToFile.gitHubAuth(url, tokens.get());

    private void fail(PluginCall call, Exception e) {
        String code = e instanceof VaultFiles.FsException ? ((VaultFiles.FsException) e).code : "EIO";
        String message = e.getMessage() == null ? e.getClass().getSimpleName() : e.getMessage();
        call.reject(message, code);
    }

    private Progress progress(String operation) {
        return new Progress() {
            /** Download progress comes per 64 KB packet; the screen needs a few updates a second. */
            private long last;
            private String lastPhase = "";

            @Override
            public void update(String phase, long done, long total) {
                long now = System.currentTimeMillis();
                if (phase.equals(lastPhase) && now - last < 200 && (total == 0 || done < total)) return;
                last = now;
                lastPhase = phase;
                JSObject p = new JSObject();
                p.put("operation", operation);
                p.put("phase", phase);
                p.put("done", done);
                p.put("total", total);
                notifyListeners("progress", p);
            }

            @Override
            public void message(String text) {
                JSObject p = new JSObject();
                p.put("operation", operation);
                p.put("phase", "server");
                p.put("message", text);
                p.put("done", 0);
                p.put("total", 0);
                notifyListeners("progress", p);
            }
        };
    }

    @PluginMethod
    public void info(PluginCall call) {
        JSObject r = new JSObject();
        r.put("root", files.root().getPath());
        call.resolve(r);
    }

    // ------------------------------------------------------------- files

    @PluginMethod
    public void stat(PluginCall call) {
        try {
            VaultFiles.Stat s = files.stat(call.getString("path"));
            JSObject r = new JSObject();
            r.put("type", s.directory ? "dir" : "file");
            r.put("size", s.size);
            r.put("mtimeMs", s.mtimeMs);
            call.resolve(r);
        } catch (Exception e) {
            fail(call, e);
        }
    }

    @PluginMethod
    public void readdir(PluginCall call) {
        try {
            JSArray names = new JSArray();
            for (String n : files.readdir(call.getString("path"))) names.put(n);
            JSObject r = new JSObject();
            r.put("names", names);
            call.resolve(r);
        } catch (Exception e) {
            fail(call, e);
        }
    }

    @PluginMethod
    public void mkdir(PluginCall call) {
        try {
            files.mkdir(call.getString("path"));
            call.resolve();
        } catch (Exception e) {
            fail(call, e);
        }
    }

    @PluginMethod
    public void rmdir(PluginCall call) {
        try {
            files.rmdir(call.getString("path"));
            call.resolve();
        } catch (Exception e) {
            fail(call, e);
        }
    }

    @PluginMethod
    public void unlink(PluginCall call) {
        try {
            files.unlink(call.getString("path"));
            call.resolve();
        } catch (Exception e) {
            fail(call, e);
        }
    }

    @PluginMethod
    public void rm(PluginCall call) {
        work.execute(() -> {
            try {
                files.removeTree(call.getString("path"));
                call.resolve();
            } catch (Exception e) {
                fail(call, e);
            }
        });
    }

    @PluginMethod
    public void rename(PluginCall call) {
        try {
            files.rename(call.getString("from"), call.getString("to"));
            call.resolve();
        } catch (Exception e) {
            fail(call, e);
        }
    }

    /** data is base64; append adds to the end of an existing file. */
    @PluginMethod
    public void writeFile(PluginCall call) {
        try {
            String data = call.getString("data", "");
            files.write(call.getString("path"), Base64.decode(data, Base64.DEFAULT), call.getBoolean("append", false));
            call.resolve();
        } catch (Exception e) {
            fail(call, e);
        }
    }

    // ------------------------------------------------------------- network

    /** One HTTP request; the response body is left in a file for the web layer to read and unlink. */
    @PluginMethod
    public void request(PluginCall call) {
        work.execute(() -> {
            try {
                Map<String, String> headers = new LinkedHashMap<>();
                JSObject h = call.getObject("headers", new JSObject());
                for (Iterator<String> it = h.keys(); it.hasNext();) {
                    String k = it.next();
                    headers.put(k, h.getString(k));
                }
                String b64 = call.getString("body");
                byte[] body = b64 == null ? null : Base64.decode(b64, Base64.DEFAULT);
                File dir = new File(files.root(), HTTP_TMP);
                if (!dir.isDirectory() && !dir.mkdirs()) throw new IOException("Cannot create " + dir);
                String name = UUID.randomUUID().toString();
                HttpToFile.Response res = HttpToFile.request(
                    call.getString("url"),
                    call.getString("method", "GET"),
                    headers,
                    body,
                    auth,
                    new File(dir, name),
                    progress("request")
                );
                JSObject r = new JSObject();
                r.put("url", res.url);
                r.put("status", res.status);
                r.put("statusText", res.statusText);
                JSObject rh = new JSObject();
                for (Map.Entry<String, String> e : res.headers.entrySet()) rh.put(e.getKey(), e.getValue());
                r.put("headers", rh);
                r.put("file", HTTP_TMP + "/" + name);
                call.resolve(r);
            } catch (Exception e) {
                fail(call, e);
            }
        });
    }

    /** Depth-1 clone of one branch into dir (relative), via dir.partial so a broken clone never looks complete. */
    @PluginMethod
    public void clone(PluginCall call) {
        work.execute(() -> {
            String dir = call.getString("dir", "vault");
            try {
                File target = files.resolve(dir);
                if (target.exists()) throw new VaultFiles.FsException("EEXIST", dir);
                File partial = files.resolve(dir + ".partial");
                VaultFiles.deleteRecursively(partial);
                ShallowClone.Result res = new ShallowClone(new HttpTransport(auth), progress("clone"))
                    .cloneInto(call.getString("url"), call.getString("branch", "main"), partial);
                if (!partial.renameTo(target)) throw new IOException("Cannot move the clone into place");
                JSObject r = new JSObject();
                r.put("head", res.head);
                r.put("files", res.files);
                call.resolve(r);
            } catch (Exception e) {
                try {
                    VaultFiles.deleteRecursively(files.resolve(dir + ".partial"));
                } catch (IOException ignored) {
                    // Left for the next attempt, which deletes it first.
                }
                fail(call, e);
            }
        });
    }

    /** Turns the packs a fetch left in gitdir (relative) into loose objects. */
    @PluginMethod
    public void explodePacks(PluginCall call) {
        work.execute(() -> {
            try {
                int n = PackExploder.explodeAll(files.resolve(call.getString("gitdir")), progress("unpack"));
                JSObject r = new JSObject();
                r.put("packs", n);
                call.resolve(r);
            } catch (Exception e) {
                fail(call, e);
            }
        });
    }

    /** Keeps the screen on while a clone or sync runs, so Android does not pause the app mid-download. */
    @PluginMethod
    public void keepAwake(PluginCall call) {
        boolean on = call.getBoolean("on", false);
        getActivity().runOnUiThread(() -> {
            if (on) getActivity().getWindow().addFlags(android.view.WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            else getActivity().getWindow().clearFlags(android.view.WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            call.resolve();
        });
    }

    // ------------------------------------------------------------- share

    /** The Claude app's package, for sending it a hand-off directly. */
    private static final String CLAUDE_PACKAGE = "com.anthropic.claude";

    /**
     * Sends text through Android's share sheet: straight to the Claude app when
     * it is installed (and accepts shared text), otherwise through the chooser.
     */
    @PluginMethod
    public void share(PluginCall call) {
        String text = call.getString("text", "");
        Intent send = new Intent(Intent.ACTION_SEND);
        send.setType("text/plain");
        send.putExtra(Intent.EXTRA_TEXT, text);
        Intent direct = new Intent(send).setPackage(CLAUDE_PACKAGE);
        JSObject r = new JSObject();
        try {
            if (direct.resolveActivity(getContext().getPackageManager()) != null) {
                direct.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                getContext().startActivity(direct);
                r.put("target", "claude");
            } else {
                Intent chooser = Intent.createChooser(send, call.getString("title", "Send to Claude"));
                chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                getContext().startActivity(chooser);
                r.put("target", "chooser");
            }
            call.resolve(r);
        } catch (Exception e) {
            call.reject("Could not open the share sheet: " + e.getMessage(), "EIO");
        }
    }

    // ------------------------------------------------------------- token

    @PluginMethod
    public void setToken(PluginCall call) {
        String token = call.getString("token", "").trim();
        if (token.isEmpty()) {
            call.reject("The token is empty", "EINVAL");
            return;
        }
        try {
            tokens.set(token);
            call.resolve();
        } catch (Exception e) {
            call.reject("Could not store the token in the Android Keystore", "EIO");
        }
    }

    @PluginMethod
    public void hasToken(PluginCall call) {
        JSObject r = new JSObject();
        r.put("value", tokens.has());
        call.resolve(r);
    }

    @PluginMethod
    public void clearToken(PluginCall call) {
        tokens.clear();
        call.resolve();
    }
}
