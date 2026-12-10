import com.kaanyusufcotuk.elma.git.HttpTransport;
import com.kaanyusufcotuk.elma.git.PackExploder;
import com.kaanyusufcotuk.elma.git.ShallowClone;
import java.io.File;

/** Command line over the app's native git code, for the Node end-to-end test. */
public class NativeGit {
    public static void main(String[] a) throws Exception {
        if (a[0].equals("clone")) {
            ShallowClone.Result r = new ShallowClone(new HttpTransport(u -> null), null).cloneInto(a[1], a[2], new File(a[3]));
            System.out.println(r.head);
        } else if (a[0].equals("explode")) {
            System.out.println(PackExploder.explodeAll(new File(a[1]), null));
        }
    }
}
