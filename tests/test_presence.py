"""Run the actual C# presence client against a private, simulated Discord pipe."""
from pathlib import Path
import subprocess
import tempfile
import unittest
import uuid

from desktop_build import COMPILER, ROOT


class PresenceTest(unittest.TestCase):
    def test_play_and_clear(self):
        src = (ROOT / "DesktopHost.cs").read_text(encoding="utf-8-sig")
        src = src[:src.index("internal sealed class PlayerHost")]
        src = "\n".join(line for line in src.splitlines()
                        if not line.startswith(("using Microsoft.", "using System.Drawing",
                                                "using System.Windows.Forms", "using System.Net.Http")))
        pipe = "maclourier-test-" + uuid.uuid4().hex + "-"
        src = (src + HARNESS).replace("discord-ipc-", pipe)
        with tempfile.TemporaryDirectory() as output:
            path = Path(output) / "Test.cs"
            path.write_text(src, encoding="utf-8-sig")
            subprocess.run([COMPILER, "/nologo", "/r:System.Web.Extensions.dll",
                            "/out:"+str(path.with_suffix(".exe")), path], check=True)
            subprocess.run([path.with_suffix(".exe")], check=True, timeout=12)


HARNESS = r"""
class Harness {
    static JavaScriptSerializer json = new JavaScriptSerializer();
    static void Check(bool valid) {
        if (!valid) throw new InvalidDataException();
    }
    static void FakeDiscord(NamedPipeServerStream server) {
        server.WaitForConnection();
        var input = new BinaryReader(server);
        var output = new BinaryWriter(server);
        for (int i=0; i<7; i++) {
            Check(input.ReadInt32()==(i==0 ? 0 : 1));
            var body = Encoding.UTF8.GetString(input.ReadBytes(input.ReadInt32()));
            var msg = json.Deserialize<Dictionary<string,object>>(body);
            object response;
            if (i==0) {
                Check((string)msg["client_id"]=="123456789012345678");
                response = new {evt="READY"};
            } else {
                Check((string)msg["cmd"]=="SET_ACTIVITY");
                var args = (Dictionary<string,object>)msg["args"];
                if (i==1 || i==3 || i==4 || i==5) {
                    var activity = (Dictionary<string,object>)args["activity"];
                    Check((int)activity["type"]==2);
                    var times=(Dictionary<string,object>)activity["timestamps"];
                    Check((int)times["end"]-(int)times["start"]==156);
                    Check((int)times["start"]==(i==1?1000:1042));
                    Check((string)activity["details"]=="Море");
                    Check((string)activity["state"]=="Маяк");
                    var assets=(Dictionary<string,object>)activity["assets"];
                    Check((string)assets["large_image"]==(i==1 ? "maclourier" : "https://i.scdn.co/image/abc"));
                    Check(assets.ContainsKey("small_image")== (i==3));
                    Check(activity.ContainsKey("buttons")== (i==3 || i==4));
                } else if (i==2) {
                    var activity = (Dictionary<string,object>)args["activity"];
                    Check(!activity.ContainsKey("timestamps"));
                    Check((string)activity["details"]=="Море");
                    Check((string)activity["state"]=="Пауза · 1:23 · Маяк");
                    var assets=(Dictionary<string,object>)activity["assets"];
                    Check((string)assets["large_image"]=="https://i.scdn.co/image/abc");
                    Check((string)assets["small_image"]=="maclourier");
                    Check((string)assets["small_text"]=="MACLOURIER | МАКЛЮРЬЕР");
                    Check((string)assets["large_text"]=="Ночь");
                    var buttons=(System.Collections.ArrayList)activity["buttons"];
                    var button=(Dictionary<string,object>)buttons[0];
                    Check((string)button["url"]=="https://soundcloud.com/test/track");
                } else Check(args["activity"]==null);
                // Simulate rejection of an unknown art asset, then accept the bare cover.
                if (i==3) response = new {evt="ERROR",nonce=msg["nonce"]};
                else response = new {nonce=msg["nonce"]};
            }
            byte[] data = Encoding.UTF8.GetBytes(json.Serialize(response));
            output.Write(1); output.Write(data.Length); output.Write(data); output.Flush();
        }
    }
    public static void Main() {
        using (var server = new NamedPipeServerStream("discord-ipc-0", PipeDirection.InOut))
        using (var client = new Presence()) {
            var task = Task.Run(()=>FakeDiscord(server));
            var msg = new Dictionary<string,object> {
                {"clientId","123456789012345678"}, {"artist","Маяк"}, {"title","Море"},{"start",1000},{"end",1156}
            };
            Check(client.Update(msg).Result=="active");
            msg["paused"]=true;msg["position"]="1:23";msg["cover"]="https://i.scdn.co/image/abc";
            msg["album"]="Ночь";msg["trackLink"]="https://soundcloud.com/test/track";
            Check(client.Update(msg).Result=="active");
            msg["paused"]=false;msg["start"]=1042;msg["end"]=1198;
            Check(client.Update(msg).Result=="active");
            msg["trackLink"]="https://example.test/recording";
            Check(client.Update(msg).Result=="active");
            msg["title"]="";
            Check(client.Update(msg).Result=="cleared");
            task.Wait();
        }
    }
}
"""
