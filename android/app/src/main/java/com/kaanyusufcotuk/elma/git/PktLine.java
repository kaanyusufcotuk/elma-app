package com.kaanyusufcotuk.elma.git;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;

/** Git's pkt-line framing: four hex digits of length (including themselves), then data; 0000 is a flush. */
public final class PktLine {
    private PktLine() {}

    /** Marks a flush packet (0000). */
    public static final byte[] FLUSH = new byte[0];

    public static void write(ByteArrayOutputStream out, String line) {
        byte[] data = line.getBytes(StandardCharsets.UTF_8);
        String len = String.format("%04x", data.length + 4);
        out.write(len.getBytes(StandardCharsets.US_ASCII), 0, 4);
        out.write(data, 0, data.length);
    }

    public static void flush(ByteArrayOutputStream out) {
        out.write('0');
        out.write('0');
        out.write('0');
        out.write('0');
    }

    /** Reads one packet; FLUSH for 0000 (and 0001/0002 delimiters); null at end of stream. */
    public static byte[] read(InputStream in) throws IOException {
        byte[] len = new byte[4];
        int got = readFully(in, len, 0, 4);
        if (got == 0) return null;
        if (got < 4) throw new IOException("Truncated pkt-line");
        int n;
        try {
            n = Integer.parseInt(new String(len, StandardCharsets.US_ASCII), 16);
        } catch (NumberFormatException e) {
            throw new IOException("Bad pkt-line length: " + new String(len, StandardCharsets.US_ASCII));
        }
        if (n < 4) return FLUSH;
        byte[] data = new byte[n - 4];
        if (readFully(in, data, 0, data.length) < data.length) throw new IOException("Truncated pkt-line");
        return data;
    }

    public static String text(byte[] pkt) {
        String s = new String(pkt, StandardCharsets.UTF_8);
        return s.endsWith("\n") ? s.substring(0, s.length() - 1) : s;
    }

    static int readFully(InputStream in, byte[] b, int off, int len) throws IOException {
        int total = 0;
        while (total < len) {
            int n = in.read(b, off + total, len - total);
            if (n < 0) break;
            total += n;
        }
        return total;
    }
}
