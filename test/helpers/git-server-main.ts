// Child process for startGitServer: serves the root given as argument.
import { serve } from "./git-server.ts";

serve(process.argv[2]!, (port) => process.send?.(port));
