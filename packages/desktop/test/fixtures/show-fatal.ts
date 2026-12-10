// Shows the Windows fatal message box: `bun show-fatal.ts <title> <message>`. It returns once closed.
import { windowsMessageBox } from "../../src/windows-message-box.ts";

const [title = "", message = ""] = process.argv.slice(2);
windowsMessageBox(title, message);
