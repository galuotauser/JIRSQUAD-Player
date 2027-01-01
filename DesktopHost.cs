// Windows WebView2 is an embedded UI here, not a local web server.
// The only page allowed to talk to the native bridge is the bundled player.
using System;
using System.Collections.Generic;
using System.IO;
using System.IO.Pipes;
using System.Diagnostics;
using System.Text;
using System.Windows.Forms;
using System.Drawing;
using System.Net;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

[assembly: System.Reflection.AssemblyTitle("MACLOURIER | МАКЛЮРЬЕР")]
[assembly: System.Reflection.AssemblyProduct("MACLOURIER | МАКЛЮРЬЕР")]
[assembly: System.Reflection.AssemblyCompany("MACLOURIER")]
[assembly: System.Reflection.AssemblyFileVersion("4.2.3.0")]

internal sealed class Presence : IDisposable {
    NamedPipeClientStream pipe;
    string application;
    // The Rich Presence image key belongs to the configured Discord application.
    const string PlayerImageKey = "maclourier";
    bool skipPlayerImage;
    readonly SemaphoreSlim busy = new SemaphoreSlim(1,1);
    readonly JavaScriptSerializer json = new JavaScriptSerializer();
    long revision;

    static string Cut(string value) {
        string v = (value ?? "").Trim();
        if (v.Length > 120) v = v.Substring(0,120).TrimEnd();
        if (v.Length > 0 && char.IsHighSurrogate(v[v.Length-1])) v = v.Substring(0,v.Length-1);
        return v.Length >= 2 ? v : v + " ·";
    }
    static string PublicTrack(string value) {
        Uri url;
        if (value==null || value.Length>500 || !Uri.TryCreate(value,UriKind.Absolute,out url) ||
            url.Scheme!="https" || !url.IsDefaultPort || url.UserInfo.Length!=0 || url.Fragment.Length!=0) return "";
        if ((url.Host=="soundcloud.com" || url.Host=="audius.co") && url.Query.Length==0 &&
            System.Text.RegularExpressions.Regex.IsMatch(url.AbsolutePath,@"^/[^/]+/[^/]+/?$")) return url.AbsoluteUri;
        if (url.Host=="music.youtube.com" && url.AbsolutePath=="/watch" &&
            System.Text.RegularExpressions.Regex.IsMatch(url.Query,@"^\?v=[A-Za-z0-9_-]{11}$")) return url.AbsoluteUri;
        return "";
    }
    void Send(int op, object body) {
        byte[] bytes = Encoding.UTF8.GetBytes(json.Serialize(body));
        var packet = new byte[bytes.Length + 8];
        BitConverter.GetBytes(op).CopyTo(packet,0);
        BitConverter.GetBytes(bytes.Length).CopyTo(packet,4);
        bytes.CopyTo(packet,8);
        var task = pipe.WriteAsync(packet,0,packet.Length);
        if (!task.Wait(1800)) throw new TimeoutException();
    }
    byte[] Read(int count) {
        var result = new byte[count];
        for (int i=0; i<count;) {
            var task = pipe.ReadAsync(result,i,count-i);
            if (!task.Wait(1800)) throw new TimeoutException();
            if (task.Result == 0) throw new EndOfStreamException();
            i += task.Result;
        }
        return result;
    }
    void WaitFor(string nonce) {
        for (int i=0;i<6;i++) {
            var header = Read(8);
            int op = BitConverter.ToInt32(header,0), size = BitConverter.ToInt32(header,4);
            if (size<0 || size>131072) throw new InvalidDataException();
            var data = json.Deserialize<Dictionary<string,object>>(Encoding.UTF8.GetString(Read(size)));
            if (op == 3) { Send(4, data); continue; }
            object evt, seen;
            data.TryGetValue("evt",out evt);
            data.TryGetValue("nonce",out seen);
            if (op==2 || Convert.ToString(evt)=="ERROR") throw new InvalidOperationException();
            if (op==1 && (nonce == null ? Convert.ToString(evt)=="READY" : Convert.ToString(seen)==nonce)) return;
        }
        throw new TimeoutException();
    }
    void Connect(string clientId) {
        if (application == clientId && pipe != null && pipe.IsConnected) return;
        Dispose();
        for (int index=0; index<10; index++) {
            var candidate = new NamedPipeClientStream(".","discord-ipc-"+index,PipeDirection.InOut,PipeOptions.Asynchronous);
            try { candidate.Connect(60); pipe=candidate; break; }
            catch (Exception) { candidate.Dispose(); }
        }
        if (pipe == null) throw new IOException();
        Send(0,new { v=1, client_id=clientId });
        WaitFor(null);
        application = clientId;
        skipPlayerImage = false;
    }
    void Set(object activity) {
        string nonce = Guid.NewGuid().ToString("N");
        Send(1,new { cmd="SET_ACTIVITY", args=new {pid=Process.GetCurrentProcess().Id, activity=activity}, nonce=nonce });
        WaitFor(nonce);
    }
    public async Task<string> Update(IDictionary<string,object> msg) {
        long ticket = Interlocked.Increment(ref revision);
        await busy.WaitAsync();
        try {
            return await Task.Run(delegate {
                if (ticket != Interlocked.Read(ref revision)) return "superseded";
                try {
                    string id=Convert.ToString(msg["clientId"]), title=Convert.ToString(msg["title"]);
                    if (String.IsNullOrWhiteSpace(title)) {
                        if (pipe != null && pipe.IsConnected) Set(null);
                        Dispose();
                        return "cleared";
                    }
                    if (!System.Text.RegularExpressions.Regex.IsMatch(id,@"^\d{17,20}$")) return "invalid";
                    Connect(id);
                    if (ticket != Interlocked.Read(ref revision)) return "superseded";
                    bool paused=msg.ContainsKey("paused") && Convert.ToBoolean(msg["paused"]);
                    string artist=Convert.ToString(msg["artist"]);
                    if(paused) artist="Пауза · "+Convert.ToString(msg["position"])+" · "+artist;
                    var activity=new Dictionary<string,object> {
                        {"type",2},{"details",Cut(title)},{"state",Cut(artist)}
                    };
                    string cover=msg.ContainsKey("cover") ? Convert.ToString(msg["cover"]) : "";
                    string album=msg.ContainsKey("album") ? Convert.ToString(msg["album"]) : "";
                    string artText=String.IsNullOrWhiteSpace(album)?Cut(title):Cut(album);
                    string link=msg.ContainsKey("trackLink")?PublicTrack(Convert.ToString(msg["trackLink"])):"";
                    if (link.Length!=0) activity["buttons"]=new [] { new {label="Открыть трек",url=link} };
                    bool hasCover=System.Text.RegularExpressions.Regex.IsMatch(cover,@"^https://(?:[\w-]+\.)*(?:scdn\.co|spotifycdn\.com|sndcdn\.com|ytimg\.com|dzcdn\.net|mzstatic\.com)/[\w./%-]{1,450}$");
                    if(hasCover)
                        activity["assets"]=new {large_image=cover,large_text=artText};
                    if(!skipPlayerImage) {
                        if(hasCover)
                            activity["assets"]=new {large_image=cover,large_text=artText,
                                small_image=PlayerImageKey,small_text="MACLOURIER | МАКЛЮРЬЕР"};
                        else
                            activity["assets"]=new {large_image=PlayerImageKey,large_text=String.IsNullOrWhiteSpace(album)?"MACLOURIER | МАКЛЮРЬЕР":artText};
                    }
                    if(!paused && msg.ContainsKey("start") && msg.ContainsKey("end") && Convert.ToInt64(msg["end"])>Convert.ToInt64(msg["start"]))
                        activity["timestamps"]=new { start=msg["start"], end=msg["end"] };
                    try { Set(activity); }
                    catch (InvalidOperationException) {
                        // An application without the logo asset should still show the track.
                        if(skipPlayerImage) {
                            if(!activity.Remove("buttons"))throw;
                            Set(activity);
                            return "active";
                        }
                        if(hasCover) activity["assets"]=new {large_image=cover,large_text=artText};
                        else activity.Remove("assets");
                        // Some installed clients reject external assets or buttons.
                        try { Set(activity); }
                        catch(InvalidOperationException) {
                            if(!activity.Remove("buttons"))throw;
                            Set(activity);
                        }
                        skipPlayerImage=true;
                    }
                    return "active";
                } catch (InvalidOperationException) { Dispose(); return "rejected"; }
                  catch (Exception) { Dispose(); return "offline"; }
            });
        } finally { busy.Release(); }
    }
    public void Dispose() {
        var current = pipe; pipe=null; application=null;
        if (current!=null) current.Dispose();
    }
}

internal sealed class PlayerHost : Form {
    const string Origin = "https://jirsquad.invalid/";
    readonly string assets, temporary;
    readonly bool previewCheck, restartCheck, startupCheck;
    bool fullscreen, readingPlaylist, mini, miniPinned;
    Rectangle beforeFull, beforeMini;
    Size beforeMiniMinimum;
    FormWindowState previousState, beforeMiniState;
    const int Rim=4;
    // Match folio.css --ui-scale for native surfaces only. The WebView itself stays at 100%.
    const float InterfaceScale=1.25f;
    [System.Runtime.InteropServices.DllImport("gdi32.dll")]
    static extern IntPtr CreateRoundRectRgn(int left,int top,int right,int bottom,int width,int height);
    [System.Runtime.InteropServices.DllImport("gdi32.dll")]
    static extern bool DeleteObject(IntPtr handle);
    [System.Runtime.InteropServices.DllImport("gdi32.dll")]
    static extern bool PtInRegion(IntPtr region,int x,int y);
    [System.Runtime.InteropServices.DllImport("user32.dll")]
    static extern int SetWindowRgn(IntPtr window,IntPtr region,bool redraw);
    [System.Runtime.InteropServices.DllImport("user32.dll")]
    static extern int GetWindowRgn(IntPtr window,IntPtr region);
    [System.Runtime.InteropServices.DllImport("user32.dll")]
    static extern uint GetDpiForWindow(IntPtr window);
    [System.Runtime.InteropServices.DllImport("dwmapi.dll")]
    static extern int DwmSetWindowAttribute(IntPtr window,int attribute,ref int value,int size);
    const int CornerPreference=33, BorderColor=34;
    // Keep GDI and WebView2 opaque surfaces above the system acrylic material.
    // The backing window never activates, takes input or appears in Alt+Tab.
    sealed class Acrylic : Form {
        [System.Runtime.InteropServices.DllImport("user32.dll")]
        static extern bool SetWindowPos(IntPtr hwnd,IntPtr after,int x,int y,int w,int h,uint flags);
        [System.Runtime.InteropServices.DllImport("dwmapi.dll")]
        static extern int DwmExtendFrameIntoClientArea(IntPtr hwnd,int[] margins);
        [System.Runtime.InteropServices.StructLayout(System.Runtime.InteropServices.LayoutKind.Sequential)]
        struct CompositionData { public int attribute; public IntPtr data; public int size; }
        [System.Runtime.InteropServices.DllImport("user32.dll")]
        static extern bool SetWindowCompositionAttribute(IntPtr hwnd,ref CompositionData data);
        bool EnableBlur(bool dark) {
            // A non-activating surface can receive a solid inactive DWM tint.
            // Prefer a live blur behind it, using our foreground as the tint.
            var policy=new[]{3,0,0,0};
            var pin=System.Runtime.InteropServices.GCHandle.Alloc(policy,System.Runtime.InteropServices.GCHandleType.Pinned);
            try{
                var data=new CompositionData{attribute=19,data=pin.AddrOfPinnedObject(),size=16};
                if(SetWindowCompositionAttribute(Handle,ref data))return true;
            }catch(EntryPointNotFoundException){}
            finally{pin.Free();}
            int transient=3,theme=dark?1:0;
            DwmSetWindowAttribute(Handle,20,ref theme,4);
            return DwmSetWindowAttribute(Handle,38,ref transient,4)==0 &&
                DwmExtendFrameIntoClientArea(Handle,new[]{-1,-1,-1,-1})==0;
        }
        protected override CreateParams CreateParams {
            get {
                var cp=base.CreateParams;
                cp.ExStyle|=0x08000000|0x80|0x20; // NOACTIVATE, TOOLWINDOW, TRANSPARENT
                return cp;
            }
        }
        public Acrylic() {
            FormBorderStyle=FormBorderStyle.None;
            ShowInTaskbar=false;
            BackColor=Color.Black;
            StartPosition=FormStartPosition.Manual;
        }
        int inset;
        Rectangle GlassBounds(Control front) {
            var b=front.Bounds;
            b.Inflate(-inset,-inset);
            return b;
        }
        public bool Place(Control front,int radius,bool dark) {
            if(SystemInformation.HighContrast || !front.Visible || !front.IsHandleCreated)return false;
            if(!EnableBlur(dark))return false;
            // Accent blur ignores a GDI region. Let DWM clip the material itself.
            // On older Windows keep even a rectangular blur inside the rounded outline.
            int round=2,none=-2;
            inset=0;
            if(DwmSetWindowAttribute(Handle,CornerPreference,ref round,4)==0)
                DwmSetWindowAttribute(Handle,BorderColor,ref none,4);
            else inset=(int)Math.Ceiling(radius*(1-Math.Sqrt(.5)));
            var b=GlassBounds(front);
            return SetWindowPos(Handle,front.Handle,b.X,b.Y,b.Width,b.Height,0x0050);
        }
        public void Follow(Control front) {
            if(!IsHandleCreated || IsDisposed || !front.IsHandleCreated)return;
            var b=GlassBounds(front);
            SetWindowPos(Handle,front.Handle,b.X,b.Y,b.Width,b.Height,0x0010);
        }
        public void Dismiss(){
            if(IsHandleCreated)SetWindowPos(Handle,IntPtr.Zero,0,0,0,0,0x0097);
        }
    }
    const int GlassRadius=8;
    const double GlassOpacity=.60;
    readonly Acrylic miniGlass=new Acrylic(), trayGlass=new Acrylic();
    void RefreshMiniGlass(){
        if(Isolated || IsDisposed || Disposing)return;
        bool show=mini && Visible && WindowState!=FormWindowState.Minimized;
        bool active=show && miniGlass.Place(this,Scaled(GlassRadius),trayStyle.panel.GetBrightness()<.5f);
        if(!active)miniGlass.Dismiss();
        Opacity=active ? GlassOpacity : 1;
    }
    bool systemCorners;
    void SetMiniBorder() {
        int color=systemCorners ? ColorTranslator.ToWin32(trayStyle.border) : -1;
        DwmSetWindowAttribute(Handle,BorderColor,ref color,sizeof(int));
    }
    Size clippedSize;
    Size innerSize;
    int innerRadius;
    void ClipContent(){
        int radius=mini || fullscreen || WindowState==FormWindowState.Maximized?0:Scaled(14)-Padding.Left;
        if(view.IsDisposed || view.Width<=0 || view.Height<=0 || (innerSize==view.Size && innerRadius==radius))return;
        innerSize=view.Size;innerRadius=radius;
        if(radius==0){view.Region=null;return;}
        using(var path=TrayStyle.Rounded(0,0,view.Width,view.Height,radius))view.Region=new Region(path);
    }
    int clippedRadius;
    bool settingClip;
    int Scaled(int pixels) {
        uint dpi=96;
        if(IsHandleCreated) try { dpi=Math.Max(96u,GetDpiForWindow(Handle)); }
        catch(EntryPointNotFoundException) {}
        return (int)Math.Round(pixels*dpi/96.0);
    }
    void RefreshWindowFrame() {
        if(settingClip)return;
        settingClip=true;
        try { ApplyWindowFrame(); }
        finally { settingClip=false; }
    }
    void ApplyWindowFrame() {
        if(!IsHandleCreated || IsDisposed || Disposing || WindowState==FormWindowState.Minimized)return;
        bool expanded=fullscreen || WindowState==FormWindowState.Maximized;
        if(mini && !expanded && !systemCorners) {
            // A GDI region has binary edges and prevents compositor rounding.
            int round=2;
            if(DwmSetWindowAttribute(Handle,CornerPreference,ref round,sizeof(int))==0 &&
                SetWindowRgn(Handle,IntPtr.Zero,true)!=0) {
                systemCorners=true;
                SetMiniBorder();
            }
        } else if(systemCorners && (!mini || expanded)) {
            systemCorners=false;
            int standard=0;
            DwmSetWindowAttribute(Handle,CornerPreference,ref standard,sizeof(int));
            SetMiniBorder();
        }
        var rim=new Padding(expanded?0:Scaled(mini?1:Rim));
        if(Padding!=rim) Padding=rim;
        ClipContent();
        int radius=expanded?0:Scaled(mini?GlassRadius:14);
        if(systemCorners) {
            clippedRadius=radius;clippedSize=Size;
            return;
        }
        if(radius==clippedRadius && (radius==0 || Size==clippedSize))return;
        if(radius==0) {
            if(SetWindowRgn(Handle,IntPtr.Zero,true)==0)return;
        } else {
            if(Width<=2*radius || Height<=2*radius)return;
            IntPtr clip=CreateRoundRectRgn(0,0,Width,Height,2*radius,2*radius);
            if(clip==IntPtr.Zero)return;
            // Windows owns the HRGN only after a successful SetWindowRgn.
            if(SetWindowRgn(Handle,clip,true)==0){DeleteObject(clip);return;}
        }
        clippedRadius=radius;clippedSize=Size;
    }
    protected override void OnHandleCreated(EventArgs e) {
        base.OnHandleCreated(e);systemCorners=false;clippedSize=System.Drawing.Size.Empty;clippedRadius=0;RefreshWindowFrame();
    }
    bool HasRoundedNativeFrame() {
        IntPtr probe=CreateRoundRectRgn(0,0,1,1,1,1);
        if(probe==IntPtr.Zero)return false;
        try {
            return GetWindowRgn(Handle,probe)>1 &&
                !PtInRegion(probe,0,0) && !PtInRegion(probe,Width-1,Height-1) &&
                PtInRegion(probe,Width/2,0) && PtInRegion(probe,0,Height/2) &&
                PtInRegion(probe,Width/2,Height/2);
        } finally { DeleteObject(probe); }
    }

    readonly WebView2 view = new WebView2();
    readonly Presence presence = new Presence();
    readonly JavaScriptSerializer json = new JavaScriptSerializer();
    readonly Dictionary<string,string> files = new Dictionary<string,string> {
        {"focus.js","text/javascript; charset=utf-8"}, {"focus.css","text/css; charset=utf-8"}, {"folio.css","text/css; charset=utf-8"},
        {"score.css","text/css; charset=utf-8"}, {"score.js","text/javascript; charset=utf-8"},
        {"personal.css","text/css; charset=utf-8"}, {"listening.js","text/javascript; charset=utf-8"},
        {"workshop.js","text/javascript; charset=utf-8"},
        {"brands/deezer.png","image/png"},
        {"index.html","text/html; charset=utf-8"}, {"app-icon.svg","image/svg+xml"}, {"app-icon.png","image/png"}, {"style.css","text/css; charset=utf-8"},
        {"spotify_hub.js","text/javascript; charset=utf-8"}, {"record_finder.js","text/javascript; charset=utf-8"},
        {"lyrics.js","text/javascript; charset=utf-8"}, {"lyrics.css","text/css; charset=utf-8"},
        {"local-media.js","text/javascript; charset=utf-8"},
        {"twilight-lake.png","image/png"}, {"horizon.jpg","image/jpeg"}, {"palette.js","text/javascript; charset=utf-8"},
        {"local-playback.js","text/javascript; charset=utf-8"}, {"music-index.js","text/javascript; charset=utf-8"},
        {"provider-links.js","text/javascript; charset=utf-8"},
        {"atlas.js","text/javascript; charset=utf-8"}, {"atlas.css","text/css; charset=utf-8"},
        {"signal.js","text/javascript; charset=utf-8"}, {"signal.css","text/css; charset=utf-8"},
        {"stage.css","text/css; charset=utf-8"}, {"signal.webp","image/webp"},
        {"cinema.js","text/javascript; charset=utf-8"}, {"cinema.css","text/css; charset=utf-8"},
        {"app.js","text/javascript; charset=utf-8"}, {"wave.js","text/javascript; charset=utf-8"},
        {"hls.min.js","text/javascript; charset=utf-8"}, {"integrations.js","text/javascript; charset=utf-8"},
        {"studio.js","text/javascript; charset=utf-8"}, {"library.js","text/javascript; charset=utf-8"}, {"riff/exports.js","text/javascript; charset=utf-8"},
        {"riff/english.js","text/javascript; charset=utf-8"},
        {"studio.css","text/css; charset=utf-8"}, {"effects.js","text/javascript; charset=utf-8"}
    };
    static readonly HttpClient http = new HttpClient(new HttpClientHandler {AllowAutoRedirect=false, UseCookies=false}) {
        Timeout=TimeSpan.FromSeconds(24), MaxResponseContentBufferSize=32L*1024*1024
    };
    static readonly string[] MediaDomains = {
        "yandex.net","userapi.com","vkuseraudio.net","deezer.net","dzcdn.net","apple.com","soundhelix.com","mzstatic.com","sndcdn.com","soundcloud.com","soundcloud.cloud","scdn.co","p.scdn.co","api.audius.co","creatornode.audius.co","ytimg.com","spotifycdn.com"
    };
    static bool MediaAllowed(Uri uri) {
        if (uri==null || uri.Scheme!="https" || !uri.IsDefaultPort || uri.UserInfo.Length!=0) return false;
        foreach (var suffix in MediaDomains)
            if (uri.IdnHost==suffix || uri.IdnHost.EndsWith("."+suffix,StringComparison.OrdinalIgnoreCase)) return true;
        return false;
    }
    bool Isolated { get { return !String.IsNullOrEmpty(temporary); } }
    bool Testing { get { return Isolated && !startupCheck; } }
    CoreWebView2 Core { get { return view.CoreWebView2; } }

    sealed class TrayStyle : ToolStripRenderer {
        public Icon logo;
        public Color panel=Color.FromArgb(20,29,27), hover=Color.FromArgb(29,43,38),
              border=Color.FromArgb(48,66,57), accent=Color.FromArgb(204,247,142),
              text=Color.FromArgb(242,248,244), muted=Color.FromArgb(161,181,173);
        public float Zoom=1;
        public int Px(int n) { return (int)Math.Round(n*Zoom); }
        public void SetPalette(IDictionary<string,object> msg) {
            panel=Read(msg,"panel",panel);hover=Read(msg,"hover",hover);
            border=Read(msg,"color",border);accent=Read(msg,"accent",accent);
            text=Read(msg,"text",text);muted=Read(msg,"muted",muted);
        }
        static Color Read(IDictionary<string,object> msg,string key,Color fallback) {
            object value;
            string hex=msg.TryGetValue(key,out value)?Convert.ToString(value):"";
            return System.Text.RegularExpressions.Regex.IsMatch(hex,@"^#[0-9a-fA-F]{6}$") ?
                ColorTranslator.FromHtml(hex):fallback;
        }
        public static System.Drawing.Drawing2D.GraphicsPath Rounded(float x,float y,float w,float h,float r) {
            var path=new System.Drawing.Drawing2D.GraphicsPath();
            float d=2*r;
            path.AddArc(x,y,d,d,180,90);path.AddArc(x+w-d,y,d,d,270,90);
            path.AddArc(x+w-d,y+h-d,d,d,0,90);path.AddArc(x,y+h-d,d,d,90,90);
            path.CloseFigure();return path;
        }
        public int CornerRadius=GlassRadius;
        public void Shape(ContextMenuStrip menu) {
            using(var path=Rounded(0,0,menu.Width,menu.Height,CornerRadius))menu.Region=new Region(path);
        }
        protected override void OnRenderToolStripBackground(ToolStripRenderEventArgs e) {
            e.Graphics.Clear(panel);
        }
        protected override void OnRenderToolStripBorder(ToolStripRenderEventArgs e) {
            e.Graphics.SmoothingMode=System.Drawing.Drawing2D.SmoothingMode.AntiAlias;
            using(var path=Rounded(.5f,.5f,e.ToolStrip.Width-1,e.ToolStrip.Height-1,CornerRadius))
            using(var pen=new Pen(border,Zoom))e.Graphics.DrawPath(pen,path);
        }
        protected override void OnRenderMenuItemBackground(ToolStripItemRenderEventArgs e) {
            if(!e.Item.Selected)return;
            var g=e.Graphics;
            g.SmoothingMode=System.Drawing.Drawing2D.SmoothingMode.AntiAlias;
            using(var bg=new SolidBrush(e.Item.Name=="quit"?Color.FromArgb(36,248,99,106):hover))
            using(var path=Rounded(Px(10),0,e.ToolStrip.Width-Px(20),e.Item.Height-1,Px(9)))g.FillPath(bg,path);
        }
        protected override void OnRenderItemText(ToolStripItemTextRenderEventArgs e) {
            var g=e.Graphics;
            bool header=e.Item.Name=="brand", quit=e.Item.Name=="quit";
            Color ink=header?accent:e.Item.Selected?(quit?Color.FromArgb(255,154,151):accent):muted;
            var save=g.Save();
            g.SmoothingMode=System.Drawing.Drawing2D.SmoothingMode.AntiAlias;
            int left=Px(30)-e.Item.Bounds.Left;
            g.TranslateTransform(left,e.Item.Height/2f-(header?Px(1):0));
            g.ScaleTransform(Zoom,Zoom);
            using(var pen=new Pen(ink,header?2.4f:1.6f)){
                pen.StartCap=pen.EndCap=System.Drawing.Drawing2D.LineCap.Round;
                if(header){
                    if(logo!=null)g.DrawIcon(logo,new Rectangle(-11,-11,22,22));
                }else if(quit){
                    g.DrawArc(pen,-7,-7,14,14,-48,276);
                    g.DrawLine(pen,0,-8,0,0);
                }else{
                    using(var path=Rounded(-8,-6,16,12,2))g.DrawPath(pen,path);
                    g.DrawLine(pen,-7,-2,7,-2);
                }
            }
            g.Restore(save);
            if(header)using(var pen=new Pen(border))g.DrawLine(pen,Px(9),e.Item.Height-Px(3),e.ToolStrip.Width-Px(17)-e.Item.Bounds.Left,e.Item.Height-Px(3));
            var bounds=new Rectangle(left+Px(21),0,e.Item.Width-Px(55),e.Item.Height-(header?Px(2):0));
            using(var font=new Font(header?"Segoe UI Semibold":"Segoe UI",Px(header?12:14),FontStyle.Regular,GraphicsUnit.Pixel))
                TextRenderer.DrawText(g,e.Item.Text,font,bounds,header||e.Item.Selected?ink:text,
                    TextFormatFlags.VerticalCenter|TextFormatFlags.SingleLine|TextFormatFlags.NoPadding);
        }
    }
    sealed class TransportKey : Button {
        readonly TrayStyle style;
        bool hot,down;
        public TransportKey(TrayStyle palette,string action) {
            style=palette;Name=action;Cursor=Cursors.Hand;
            FlatStyle=FlatStyle.Flat;FlatAppearance.BorderSize=0;
            SetStyle(ControlStyles.UserPaint|ControlStyles.OptimizedDoubleBuffer,true);
        }
        public bool Playing;
        protected override void OnMouseEnter(EventArgs e){hot=true;Invalidate();base.OnMouseEnter(e);}
        protected override void OnMouseLeave(EventArgs e){hot=down=false;Invalidate();base.OnMouseLeave(e);}
        protected override void OnMouseDown(MouseEventArgs e){down=true;Invalidate();base.OnMouseDown(e);}
        protected override void OnMouseUp(MouseEventArgs e){down=false;Invalidate();base.OnMouseUp(e);}
        protected override void OnPaint(PaintEventArgs e) {
            var g=e.Graphics;
            g.Clear(style.panel);
            g.SmoothingMode=System.Drawing.Drawing2D.SmoothingMode.AntiAlias;
            g.TranslateTransform(Width/2f,Height/2f);
            float scale=style.Zoom*(down?.92f:1f);
            g.ScaleTransform(scale,scale);
            bool center=Name=="toggle";
            if(center || hot || Focused){
                using(var brush=new SolidBrush(center?(hot?ControlPaint.Light(style.accent):style.accent):style.hover))
                    g.FillEllipse(brush,-19,-19,38,38);
            }
            using(var ink=new SolidBrush(center?style.panel:Enabled?style.text:style.border)){
                if(center && Playing){
                    g.FillRectangle(ink,-6,-7,4,14);g.FillRectangle(ink,2,-7,4,14);
                }else{
                    if(Name=="previous")g.ScaleTransform(-1,1);
                    g.FillPolygon(ink,new[]{new Point(-5,-7),new Point(-5,7),new Point(center?8:5,0)});
                    if(!center)g.FillRectangle(ink,5,-7,2,14);
                }
            }
        }
    }

    sealed class TrayDeck : Panel {
        readonly TrayStyle style;
        readonly TransportKey toggle;
        string title="Ничего не выбрано", artist="Включите Волну";
        Bitmap cover;
        readonly Action<string> command;
        int volume;
        bool dragging;
        void SetVolume(int value){
            value=Math.Max(0,Math.Min(100,value));
            if(value==volume)return;
            volume=value;
            Invalidate();
            command("volume:"+value);
        }
        void DragVolume(int x){
            SetVolume((int)Math.Round((x-style.Px(16))*100.0/style.Px(216)));
        }
        protected override void OnMouseDown(MouseEventArgs e){
            base.OnMouseDown(e);
            if(e.Button!=MouseButtons.Left || e.Y<style.Px(127))return;
            dragging=true;Capture=true;DragVolume(e.X);
        }
        protected override void OnMouseMove(MouseEventArgs e){
            base.OnMouseMove(e);
            if(dragging)DragVolume(e.X);
        }
        protected override void OnMouseUp(MouseEventArgs e){
            dragging=false;Capture=false;base.OnMouseUp(e);
        }
        protected override void OnMouseCaptureChanged(EventArgs e){
            if(!Capture)dragging=false;
            base.OnMouseCaptureChanged(e);
        }
        protected override void OnMouseWheel(MouseEventArgs e){
            SetVolume(volume+Math.Sign(e.Delta)*5);
        }
        public TrayDeck(TrayStyle palette,Action<string> send) {
            style=palette;DoubleBuffered=true;
            command=send;
            Size=new Size(style.Px(286),style.Px(168));
            var actions=new[]{"previous","toggle","next"};
            var labels=new[]{"Предыдущий трек","Воспроизвести","Следующий трек"};
            for(int i=0;i<3;i++){
                var button=new TransportKey(style,actions[i]){
                    AccessibleName=labels[i],Enabled=i==1,
                    Bounds=new Rectangle(style.Px(62+i*58),style.Px(82),style.Px(42),style.Px(42))
                };
                if(i==1)toggle=button;
                button.Click+=delegate {send(button.Name);};
                Controls.Add(button);
            }
        }
        public void Sync(IDictionary<string,object> data) {
            if(!dragging && data.ContainsKey("volume"))volume=Convert.ToInt32(data["volume"]);
            title=Convert.ToString(data["title"]);artist=Convert.ToString(data["artist"]);
            toggle.Playing=Convert.ToBoolean(data["playing"]);
            toggle.AccessibleName=toggle.Playing?"Пауза":"Воспроизвести";
            Controls["next"].Enabled=Controls["previous"].Enabled=Convert.ToBoolean(data["queued"]);
            if(data.ContainsKey("art")){
                if(cover!=null){cover.Dispose();cover=null;}
                string art=Convert.ToString(data["art"]);
                if(art.Length>0)try{
                    using(var stream=new MemoryStream(Convert.FromBase64String(art)))
                    using(var image=Image.FromStream(stream)){
                        if(image.Width==120 && image.Height==120)cover=new Bitmap(image);
                    }
                }catch(ArgumentException){}catch(FormatException){}
            }
            Invalidate(true);
        }
        protected override void Dispose(bool disposing){
            if(disposing && cover!=null)cover.Dispose();
            base.Dispose(disposing);
        }
        protected override void OnPaint(PaintEventArgs e) {
            var g=e.Graphics;g.Clear(style.panel);
            g.SmoothingMode=System.Drawing.Drawing2D.SmoothingMode.AntiAlias;
            var art=new Rectangle(style.Px(12),style.Px(11),style.Px(58),style.Px(58));
            using(var path=TrayStyle.Rounded(art.X,art.Y,art.Width,art.Height,style.Px(10))){
                var saved=g.Save();g.SetClip(path);
                if(cover!=null){
                    g.InterpolationMode=System.Drawing.Drawing2D.InterpolationMode.HighQualityBicubic;
                    g.DrawImage(cover,art);
                }else{
                    using(var brush=new SolidBrush(style.hover))g.FillPath(brush,path);
                    using(var pen=new Pen(style.accent,2*style.Zoom)){
                        g.DrawEllipse(pen,style.Px(27),style.Px(26),style.Px(28),style.Px(28));
                        g.DrawEllipse(pen,style.Px(37),style.Px(36),style.Px(8),style.Px(8));
                    }
                }
                g.Restore(saved);
            }
            var flags=TextFormatFlags.NoPadding|TextFormatFlags.SingleLine|TextFormatFlags.NoPrefix|
                TextFormatFlags.EndEllipsis|TextFormatFlags.VerticalCenter;
            using(var font=new Font("Segoe UI Semibold",style.Px(16),FontStyle.Regular,GraphicsUnit.Pixel))
                TextRenderer.DrawText(g,title,font,new Rectangle(style.Px(84),style.Px(16),style.Px(190),style.Px(25)),style.text,flags);
            using(var font=new Font("Segoe UI",style.Px(13),FontStyle.Regular,GraphicsUnit.Pixel))
                TextRenderer.DrawText(g,artist,font,new Rectangle(style.Px(84),style.Px(41),style.Px(190),style.Px(22)),style.muted,flags);
            int x=style.Px(16),y=style.Px(143),w=style.Px(216),r=style.Px(5);
            int thumb=x+w*volume/100;
            using(var rail=new Pen(style.border,style.Px(3)))
            using(var fill=new Pen(style.accent,style.Px(3)))
            using(var knob=new SolidBrush(style.accent)){
                g.DrawLine(rail,x,y,x+w,y);
                g.DrawLine(fill,x,y,thumb,y);
                g.FillEllipse(knob,thumb-r,y-r,2*r,2*r);
            }
            using(var font=new Font("Segoe UI",style.Px(12),FontStyle.Regular,GraphicsUnit.Pixel))
                TextRenderer.DrawText(g,volume+"%",font,new Rectangle(style.Px(235),y-style.Px(12),style.Px(41),style.Px(24)),
                    style.text,TextFormatFlags.Right|TextFormatFlags.VerticalCenter|TextFormatFlags.NoPadding);
            using(var pen=new Pen(style.border))g.DrawLine(pen,style.Px(9),Height-3,style.Px(277),Height-3);
        }
    }
    TrayDeck deck;
    readonly TrayStyle trayStyle=new TrayStyle();
    NotifyIcon tray;
    readonly Icon trayIcon;
    bool closeToTray, exiting;
    void RestorePlayer() {
        Show();
        if (WindowState==FormWindowState.Minimized) WindowState=FormWindowState.Normal;
        Activate();
        view.Focus();
    }
    void ExitPlayer() {
        exiting=true;
        Close();
    }
    void ConfigureTray(bool enabled) {
        if (!Isolated && enabled && tray==null) {
            using(var g=CreateGraphics()){
                var area=Screen.FromControl(this).WorkingArea;
                trayStyle.Zoom=Math.Min(InterfaceScale*g.DpiX/96f,Math.Min((area.Width-16)/302f,(area.Height-16)/304f));
            }
            var menu=new ContextMenuStrip { ShowImageMargin=false,ShowCheckMargin=false,
                Renderer=trayStyle,AutoSize=false };
            trayStyle.logo=trayIcon ?? Icon;
            menu.Items.Add(new ToolStripLabel("MACLOURIER | МАКЛЮРЬЕР"){Name="brand"});
            deck=new TrayDeck(trayStyle,delegate(string action){
                if(Core!=null && Core.Source==Origin)
                    Core.PostWebMessageAsJson(json.Serialize(new {trayAction=action}));
            });
            menu.Items.Add(new ToolStripControlHost(deck){Name="deck",Padding=Padding.Empty});
            menu.Items.Add("Открыть плеер",null,delegate { RestorePlayer(); }).Name="open";
            menu.Items.Add("Выйти",null,delegate { ExitPlayer(); }).Name="quit";
            int width=trayStyle.Px(302), height=trayStyle.Px(12);
            foreach(ToolStripItem item in menu.Items) {
                item.AutoSize=false;item.Margin=Padding.Empty;
                item.Size=new Size(width-menu.Padding.Horizontal,trayStyle.Px(item.Name=="brand"?44:item.Name=="deck"?168:40));
                height+=item.Height;
            }
            menu.Size=new Size(width,height);
            trayStyle.CornerRadius=Scaled(GlassRadius);
            trayStyle.Shape(menu);
            menu.Opened+=delegate {
                menu.Opacity=trayGlass.Place(menu,trayStyle.CornerRadius,trayStyle.panel.GetBrightness()<.5f) ? GlassOpacity : 1;
            };
            menu.Closed+=delegate {trayGlass.Dismiss();};
            tray=new NotifyIcon { Icon=trayIcon ?? Icon, Text=Text, ContextMenuStrip=menu };
            tray.MouseClick+=delegate(object sender, MouseEventArgs e) {
                if(e.Button==MouseButtons.Left) RestorePlayer();
            };
        }
        if(tray!=null) tray.Visible=enabled;
        closeToTray=enabled;
    }
    protected override void OnFormClosing(FormClosingEventArgs e) {
        if(!exiting && closeToTray && tray!=null && tray.Visible && e.CloseReason==CloseReason.UserClosing) {
            e.Cancel=true;
            Hide();
            return;
        }
        base.OnFormClosing(e);
    }

    // WebView2 can remain visible to the document while a host is in the tray.
    // Avoid suspending the renderer: audio, media keys and playlists must stay live.
    bool? lastVisualState;
    async void PublishVisualState() {
        if (IsDisposed || Disposing || exiting || view.IsDisposed || Core==null) return;
        bool visible = Visible && WindowState!=FormWindowState.Minimized;
        if (lastVisualState == visible) return;
        lastVisualState=visible;
        try {
            await Core.ExecuteScriptAsync("window.dispatchEvent(new CustomEvent('maclourier:visibility',{detail:"+
                (visible?"true":"false")+"}))");
        } catch (InvalidOperationException) { lastVisualState=null; }
          catch (System.Runtime.InteropServices.COMException) { lastVisualState=null; }
    }

    PlayerHost(string[] args) {
        foreach(string photo in new [] {"amber","gold","jade","blue","violet","rose","silver"})
            files["waves/"+photo+".png"]="image/png";
        for(int i=1;i<=10;i++)files["print-"+i+".jpg"]="image/jpeg";
        foreach(string brand in new [] {"spotify","soundcloud","applemusic","audius","youtube","youtubemusic","yandexmusic","vk"})
            files["brands/"+brand+".svg"]="image/svg+xml";
        assets=args[0];
        startupCheck=args.Length>2 && args[2]=="--startup-check";
        previewCheck=args.Length>2 && args[2]=="--preview-check";
        restartCheck=args.Length>2 && args[args.Length-1]=="--restart-check";
        foreach(string name in new [] {"Unbounded","Onest","LibertinusSerif-Regular","LibertinusSerif-Bold"})
            files["fonts/"+name+".ttf"]="font/ttf";
        FormBorderStyle=FormBorderStyle.None;
        Padding=new Padding(Rim);
        Resize+=delegate { RefreshWindowFrame(); ApplyInterfaceZoom(); };
        if (args.Length>1) temporary=args[1];
        Text="MACLOURIER | МАКЛЮРЬЕР";
        BackColor=Color.FromArgb(11,12,16);
        StartPosition=FormStartPosition.CenterScreen;
        AutoScaleMode=AutoScaleMode.Dpi;
        ClientSize = new Size(1320,860);
        MinimumSize = new Size(640,500);
        // The taskbar uses the window icon, not the notification area artwork.
        var ico=Path.Combine(assets,"app-icon.ico");
        if (File.Exists(ico)) trayIcon=new Icon(ico);
        var windowIco=Path.Combine(assets,"window-icon.ico");
        if (File.Exists(windowIco)) Icon=new Icon(windowIco);
        else if (trayIcon!=null) Icon=trayIcon;
        if (Isolated) { ShowInTaskbar=false; Opacity=0; }
        view.Dock=DockStyle.Fill;
        view.SizeChanged+=delegate {ClipContent();};
        VisibleChanged+=delegate {if(mini)RefreshMiniGlass();};
        Resize+=delegate {if(mini)RefreshMiniGlass();};
        view.DefaultBackgroundColor=BackColor;
        Controls.Add(view);
        Shown+=Initialize;
        FormClosed+=delegate {
            miniGlass.Dispose();trayGlass.Dispose();
            if(tray!=null) {
                tray.Visible=false;
                tray.ContextMenuStrip.Dispose();
                tray.Dispose();
            }
            if (trayIcon!=null && !Object.ReferenceEquals(Icon,trayIcon)) trayIcon.Dispose();
            presence.Dispose();view.Dispose();
        };
    }
    // Keep a small, native resize rim outside the web view.
    protected override void WndProc(ref Message m) {
        const int WmNcHitTest=0x84;
        base.WndProc(ref m);
        // Keep the blur immediately below the player when it moves, gains
        // focus or changes its always-on-top state.
        if(m.Msg==0x0047 && mini && Visible && WindowState!=FormWindowState.Minimized)
            miniGlass.Follow(this);
        if(m.Msg==0x02E0) RefreshWindowFrame(); // WM_DPICHANGED
        if(m.Msg!=WmNcHitTest || fullscreen || WindowState!=FormWindowState.Normal || Testing) return;
        var pt=PointToClient(Cursor.Position);
        int rim=Scaled(Rim), diagonal=Scaled(18);
        bool l=pt.X<rim, r=pt.X>=Width-rim, t=pt.Y<rim, b=pt.Y>=Height-rim;
        if(l||r||t||b) {
            bool nearL=pt.X<diagonal, nearR=pt.X>=Width-diagonal;
            bool nearT=pt.Y<diagonal, nearB=pt.Y>=Height-diagonal;
            m.Result=(IntPtr)(nearT && nearL?13:nearT && nearR?14:
                nearB && nearL?16:nearB && nearR?17:t?12:b?15:l?10:11);
        }
    }
    void ApplyInterfaceZoom() {
        if (!IsHandleCreated || view.IsDisposed || view.CoreWebView2==null || WindowState==FormWindowState.Minimized) return;
        // Never stack saved window/fullscreen zoom settings on top of the document zoom.
        if (Math.Abs(view.ZoomFactor-1)>.001) view.ZoomFactor=1;
    }
    Color canvasColor=Color.FromArgb(11,12,16);
    void ToggleMini(string anchor) {
        if (fullscreen) return;
        if (mini) {
            mini=false;
            BackColor=canvasColor;
            RefreshMiniGlass();
            TopMost=false;
            MinimumSize=beforeMiniMinimum;
            Bounds=beforeMini;
            WindowState=beforeMiniState;
            return;
        }
        var work=Screen.FromControl(this).WorkingArea;
        float dpi;
        using(var graphics=CreateGraphics()) dpi=InterfaceScale*graphics.DpiX/96f;
        beforeMiniState=WindowState;
        beforeMini=WindowState==FormWindowState.Normal?Bounds:RestoreBounds;
        beforeMiniMinimum=MinimumSize;
        WindowState=FormWindowState.Normal;
        var width=(int)Math.Round(455*dpi);
        var height=(int)Math.Round(242*dpi);
        MinimumSize=new Size((int)Math.Round(355*dpi),(int)Math.Round(213*dpi));
        var x=Math.Min(Math.Max(work.Left,beforeMini.Right-width),Math.Max(work.Left,work.Right-width));
        var y=Math.Min(Math.Max(work.Top,beforeMini.Bottom-height),Math.Max(work.Top,work.Bottom-height));
        if (anchor=="tl" || anchor=="tr" || anchor=="bl" || anchor=="br") {
            x=anchor[1]=='l'?work.Left:Math.Max(work.Left,work.Right-width);
            y=anchor[0]=='t'?work.Top:Math.Max(work.Top,work.Bottom-height);
        }
        Bounds=new Rectangle(x,y,width,height);
        TopMost=miniPinned;
        mini=true;
        BackColor=trayStyle.border;
        RefreshMiniGlass();
        RefreshWindowFrame();
    }
    void WindowCommand(IDictionary<string,object> msg) {
        var action=Convert.ToString(msg["action"]);
        if (action=="zoom") { ApplyInterfaceZoom(); return; }
        if (action=="palette") {
            trayStyle.SetPalette(msg);
            if(tray!=null)tray.ContextMenuStrip.Invalidate(true);
            if(deck!=null)deck.Invalidate(true);
            object frame;
            string color=Convert.ToString(msg.TryGetValue("canvas",out frame) ? frame : msg["panel"]);
            if (System.Text.RegularExpressions.Regex.IsMatch(color, @"^#[0-9a-fA-F]{6}$")) {
                canvasColor=ColorTranslator.FromHtml(color);
                BackColor=mini?trayStyle.border:canvasColor;
                if(systemCorners)SetMiniBorder();
            }
            return;
        }
        if (action=="mini") {
            object pinned;
            if (!mini && msg.TryGetValue("pinned",out pinned) && pinned is bool) miniPinned=(bool)pinned;
            object anchor;
            ToggleMini(msg.TryGetValue("anchor",out anchor)?anchor as string:null);
            RefreshWindowFrame();
            ApplyInterfaceZoom();
            return;
        }
        if (action=="mini-pin") {
            if (mini) { miniPinned=!miniPinned; TopMost=miniPinned; }
            return;
        }
        if (action=="fullscreen") {
            if (mini) return;
            if (!fullscreen) {
                var screen=Screen.FromControl(this);
                previousState=WindowState;
                beforeFull=WindowState==FormWindowState.Normal?Bounds:RestoreBounds;
                fullscreen=true;
                WindowState=FormWindowState.Normal; Padding=Padding.Empty;
                Bounds=screen.Bounds;
            } else {
                fullscreen=false; Padding=new Padding(Rim); Bounds=beforeFull; WindowState=previousState;
            }
            RefreshWindowFrame();
        } else if (!Testing && !fullscreen && !mini && action=="maximize") {
            MaximizedBounds=Screen.FromControl(this).WorkingArea;
            WindowState=WindowState==FormWindowState.Maximized ? FormWindowState.Normal : FormWindowState.Maximized;
        } else if (!Testing && action=="minimize") WindowState=FormWindowState.Minimized;
        else if (!Testing && action=="close") BeginInvoke(new Action(Close));
    }
    void Fail(string reason) {
        if (Isolated) File.WriteAllText(Path.Combine(temporary,"failure.txt"),reason);
        else MessageBox.Show(this,reason,Text,MessageBoxButtons.OK,MessageBoxIcon.Error);
        Environment.ExitCode=1; ExitPlayer();
    }
    async void Initialize(object sender,EventArgs args) {
        try {
            string profile=Isolated ? Path.Combine(temporary,"profile") :
                Path.Combine(Environment.GetEnvironmentVariable("MACLOURIER_DATA"),"desktop");
            var env=await CoreWebView2Environment.CreateAsync(null,profile);
            await view.EnsureCoreWebView2Async(env);
            ApplyInterfaceZoom();
            Core.Settings.AreHostObjectsAllowed=false;
            Core.Settings.IsStatusBarEnabled=false;
            Core.Settings.IsNonClientRegionSupportEnabled=true;
            Core.Settings.AreBrowserAcceleratorKeysEnabled=false;
            Core.Settings.AreDefaultContextMenusEnabled=false;
            Core.Settings.IsGeneralAutofillEnabled=false;
            Core.Settings.IsPasswordAutosaveEnabled=false;
            Core.NavigationStarting+=delegate(object s,CoreWebView2NavigationStartingEventArgs e) {
                if (e.Uri != Origin && e.Uri != Origin+"index.html") e.Cancel=true;
            };
            Core.NewWindowRequested+=delegate(object s,CoreWebView2NewWindowRequestedEventArgs e) {
                e.Handled=true;
                Uri uri;
                if (!Testing && e.IsUserInitiated && Uri.TryCreate(e.Uri,UriKind.Absolute,out uri) &&
                    uri.Scheme=="https" && uri.IsDefaultPort && uri.UserInfo.Length==0 &&
                    (uri.Host=="developer.spotify.com" || uri.Host=="open.spotify.com" || uri.Host=="spotify.link" ||
                    uri.Host=="audius.co" || uri.Host=="music.youtube.com" || uri.Host=="soundcloud.com" ||
                    uri.Host=="discord.com" || uri.Host=="accounts.spotify.com" ||
                    uri.Host=="music.yandex.ru" || uri.Host=="music.yandex.com" || uri.Host=="music.yandex.kz" ||
                    uri.Host=="music.yandex.by" || uri.Host=="vk.com" || uri.Host=="vk.ru" || uri.Host=="music.vk.com" ||
                    uri.Host=="m.vk.com" || uri.Host=="m.vk.ru" || uri.Host=="www.soundcloud.com" ||
                    uri.Host=="on.soundcloud.com" || uri.Host=="m.soundcloud.com" || uri.Host=="deezer.com" ||
                    uri.Host=="link.deezer.com" || uri.Host=="deezer.page.link" ||
                    uri.Host=="music.apple.com" || uri.Host=="www.deezer.com")) {
                    try { Process.Start(new ProcessStartInfo(uri.AbsoluteUri) { UseShellExecute=true }); } catch { }
                }
            };
            Core.AddWebResourceRequestedFilter(Testing ? "*" : Origin+"*",CoreWebView2WebResourceContext.All);
            Core.WebResourceRequested+=Resource;
            Core.WebMessageReceived+=Message;
            if (Testing) {
                await Core.AddScriptToExecuteOnDocumentCreatedAsync(
                    "window.__previewCheck="+(previewCheck?"true":"false")+";window.__smoke=true;window.__errors=[];addEventListener('error',function(e){if(e.message)__errors.push(e.message)});"+
                    "window.__launch=[];for(const type of ['animationstart','animationend'])addEventListener(type,e=>{if(e.target.closest('#launch'))__launch.push([e.animationName,type,performance.now()])});"+
                    "addEventListener('unhandledrejection',function(e){__errors.push(String(e.reason))})");
                Core.NavigationCompleted+=Check;
            }
            if (startupCheck) Core.NavigationCompleted+=CheckStartup;
            Core.NavigationCompleted+=delegate { lastVisualState=null; PublishVisualState(); };
            VisibleChanged+=delegate { PublishVisualState(); };
            Resize+=delegate { PublishVisualState(); };
            ReadReplies();
            Core.Navigate(Origin);
        } catch (Exception ex) { Fail("Не удалось запустить окно. Проверьте Microsoft Edge WebView2 Runtime.\n"+ex.Message); }
    }
    void ReadReplies() {
        Task.Run(delegate {
            try {
                for (;;) {
                    string line=Console.ReadLine();
                    if (line==null) break;
                    string msg=line;
                    BeginInvoke(new Action(delegate {
                        if (!view.IsDisposed && Core!=null && Core.Source==Origin) Core.PostWebMessageAsJson(msg);
                    }));
                }
                BeginInvoke(new Action(ExitPlayer));
            } catch (Exception) { }
        });
    }
    async void Message(object sender,CoreWebView2WebMessageReceivedEventArgs e) {
        if (e.Source!=Origin || e.WebMessageAsJson.Length>65536) return;
        try {
            var request=json.Deserialize<Dictionary<string,object>>(e.WebMessageAsJson);
            if (Convert.ToString(request["op"])=="trayTrack") {
                if(deck!=null)deck.Sync((IDictionary<string,object>)request["args"]);
                return;
            }
            if(e.WebMessageAsJson.Length>8192)return;
            if (Convert.ToString(request["op"])=="playlist.view") {
                if (readingPlaylist) {
                    Core.PostWebMessageAsJson(json.Serialize(new {id=request["id"],error="Загрузка уже идёт."}));
                    return;
                }
                readingPlaylist=true;
                try {
                    var opts=(IDictionary<string,object>)request["args"];
                    var url=Convert.ToString(opts["url"]);
                    if (Testing)
                        throw new InvalidOperationException();
                    var result=await PlaylistView.Read(this,Core.Environment,url,Convert.ToInt32(opts["total"]));
                    if(!view.IsDisposed)Core.PostWebMessageAsJson(json.Serialize(new {id=request["id"],result=result}));
                } catch (Exception) {
                    if(!view.IsDisposed)Core.PostWebMessageAsJson(json.Serialize(new {id=request["id"],error="Площадка не показала треки. Скопируйте список из плейлиста и вставьте ниже."}));
                } finally { readingPlaylist=false; }
                return;
            }
            if (Convert.ToString(request["op"])=="tray") {
                var options=(IDictionary<string,object>)request["args"];
                ConfigureTray(Convert.ToBoolean(options["enabled"]));
                Core.PostWebMessageAsJson(json.Serialize(new { id=request["id"], result=closeToTray }));
                return;
            }
            if (Convert.ToString(request["op"])=="window") {
                WindowCommand((IDictionary<string,object>)request["args"]);
                if (!view.IsDisposed) Core.PostWebMessageAsJson(json.Serialize(new { id=request["id"], result=new { fullscreen=fullscreen, maximized=WindowState==FormWindowState.Maximized, mini=mini, pinned=mini && TopMost } }));
                return;
            }
            if (Convert.ToString(request["op"])=="presence") {
                string status=Testing ? "testing" : await presence.Update((IDictionary<string,object>)request["args"]);
                if (!view.IsDisposed) Core.PostWebMessageAsJson(json.Serialize(new { id=request["id"], result=status }));
                return;
            }
            Console.WriteLine(json.Serialize(request));
        } catch (Exception) { }
    }
    static readonly HttpClient loopback = new HttpClient(new HttpClientHandler {
        UseProxy=false, AllowAutoRedirect=false, UseCookies=false
    }) { Timeout=TimeSpan.FromSeconds(16), MaxResponseContentBufferSize=2097152 };
    static string MediaType(string content) {
        if (content=="audio/x-m4p" || content=="audio/x-m4a" || content=="audio/m4a") return "audio/mp4";
        if (!String.IsNullOrEmpty(content) && (content.StartsWith("audio/") || content.StartsWith("video/") ||
            content=="application/octet-stream" || content=="application/mp4")) return content;
        return "application/octet-stream";
    }
    async Task<CoreWebView2WebResourceResponse> GetMedia(Uri target,string range,bool local=false,bool artwork=false) {
        bool audius=target!=null && target.IdnHost=="api.audius.co" && MediaAllowed(target)
            && System.Text.RegularExpressions.Regex.IsMatch(target.AbsolutePath,@"^/v1/tracks/[\w-]{3,48}/stream$");
        for (int attempt=0; attempt<4; attempt++) {
            // One provider-owned storage host, only reachable via an official stream redirect.
            bool storage=audius && attempt>0 && target.IdnHost=="validator.eeba4a6ca56a0d87af802270217c2a51.r2.cloudflarestorage.com"
                && target.Scheme=="https" && target.IsDefaultPort && target.UserInfo.Length==0;
            if (!local && !storage && !MediaAllowed(target)) break;
            using (var req=new HttpRequestMessage(HttpMethod.Get,target)) {
                req.Headers.UserAgent.ParseAdd("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/140.0 Safari/537.36");
                RangeHeaderValue parsed;
                if (!String.IsNullOrEmpty(range) && RangeHeaderValue.TryParse(range,out parsed) && parsed.Ranges.Count==1) {
                    foreach (var part in parsed.Ranges) {
                        if (part.From.HasValue && !part.To.HasValue)
                            req.Headers.Range=new RangeHeaderValue(part.From.Value,part.From.Value+2097151);
                        else req.Headers.Range=parsed;
                    }
                }
                using (var res=await (local?loopback:http).SendAsync(req)) {
                    if ((int)res.StatusCode>=300 && (int)res.StatusCode<400 && res.Headers.Location!=null) {
                        if(local) break;
                        target=new Uri(target,res.Headers.Location); continue;
                    }
                    if (!res.IsSuccessStatusCode) break;
                    var buffer=await res.Content.ReadAsByteArrayAsync();
                    string mime=MediaType(res.Content.Headers.ContentType==null ? null : res.Content.Headers.ContentType.MediaType);
                    if (artwork) {
                        mime=res.Content.Headers.ContentType==null?"":res.Content.Headers.ContentType.MediaType;
                        if(mime!="image/jpeg" && mime!="image/png" && mime!="image/webp") break;
                    }
                    string headers="Content-Type: "+mime+"\r\nContent-Length: "+buffer.Length+"\r\nAccept-Ranges: bytes\r\nX-Content-Type-Options: nosniff";
                    if(artwork) headers+="\r\nCache-Control: private, max-age=3600";
                    if (res.Content.Headers.ContentRange!=null) headers+="\r\nContent-Range: "+res.Content.Headers.ContentRange;
                    return Core.Environment.CreateWebResourceResponse(new MemoryStream(buffer,false),(int)res.StatusCode,
                        (int)res.StatusCode==206 ? "Partial Content" : "OK",headers);
                }
            }
        }
        return Missing();
    }
    CoreWebView2WebResourceResponse Missing() {
        return Core.Environment.CreateWebResourceResponse(new MemoryStream(),404,"Not Found","Cache-Control: no-store");
    }
    async void Resource(object sender, CoreWebView2WebResourceRequestedEventArgs e) {
        var defer=e.GetDeferral();
        try {
            string url=e.Request.Uri;
            if (!url.StartsWith(Origin,StringComparison.Ordinal) || e.Request.Method!="GET") { e.Response=Missing(); return; }
            string route=url.Substring(Origin.Length);
            if (route=="") route="index.html";
            string type;
            if (files.TryGetValue(route,out type)) {
                string path=Path.Combine(route=="hls.min.js" ? AppDomain.CurrentDomain.BaseDirectory : assets,route);
                string headers="Content-Type: "+type+"\r\nCache-Control: no-store\r\nX-Content-Type-Options: nosniff";
                if (route=="index.html") headers+="\r\nContent-Security-Policy: default-src 'self'; style-src 'self' 'unsafe-inline'; "+ 
                    "script-src 'self' https://sdk.scdn.co; script-src-attr 'none'; img-src 'self' data: blob: https:; media-src 'self' blob: data:; "+
                    "worker-src 'self' blob:; frame-src https://sdk.scdn.co https://*.spotify.com; connect-src 'self' blob: https: wss://*.spotify.com; base-uri 'none'; object-src 'none'";
                e.Response=Core.Environment.CreateWebResourceResponse(new MemoryStream(File.ReadAllBytes(path),false),200,"OK",headers);
            } else if ((!Testing || previewCheck) && System.Text.RegularExpressions.Regex.IsMatch(route,@"^api/full/[a-f0-9]{48}$")) {
                int port=int.Parse(Environment.GetEnvironmentVariable("MACLOURIER_AUDIO_PORT"));
                var target=new Uri("http://127.0.0.1:"+port+"/"+route.Substring(9));
                string range=e.Request.Headers.Contains("Range") ? e.Request.Headers.GetHeader("Range") : "";
                var response=await GetMedia(target,range,true);
                if (!view.IsDisposed) e.Response=response;
            } else if ((!Testing || previewCheck) && route.StartsWith("api/art?u=",StringComparison.Ordinal)) {
                var response=await GetMedia(new Uri(Uri.UnescapeDataString(route.Substring(10))),"",false,true);
                if (!view.IsDisposed) e.Response=response;
            } else if ((!Testing || previewCheck) && route.StartsWith("api/proxy?u=",StringComparison.Ordinal) &&
                       (e.ResourceContext==CoreWebView2WebResourceContext.Media || e.ResourceContext==CoreWebView2WebResourceContext.Fetch ||
                        e.ResourceContext==CoreWebView2WebResourceContext.XmlHttpRequest || e.ResourceContext==CoreWebView2WebResourceContext.Other)) {
                string range=e.Request.Headers.Contains("Range") ? e.Request.Headers.GetHeader("Range") : "";
                var target=new Uri(Uri.UnescapeDataString(route.Substring("api/proxy?u=".Length)),UriKind.Absolute);
                var response=await GetMedia(target,range);
                if (!view.IsDisposed) e.Response=response;
            } else e.Response=Missing();
        } catch (Exception) { if (!view.IsDisposed) try { e.Response=Missing(); } catch { } }
          finally { try { defer.Complete(); } catch { } }
    }
    // Real startup and account bridge, isolated data folder. No smoke script.
    async void CheckStartup(object sender, CoreWebView2NavigationCompletedEventArgs e) {
        try {
            if (!e.IsSuccess) throw new InvalidOperationException(e.WebErrorStatus.ToString());
            await Task.Delay(5200);
            string result=await Core.ExecuteScriptAsync("({scale:Number(getComputedStyle(document.documentElement).zoom)===1.25,"+
                "desktop:location.origin==='https://jirsquad.invalid',"+
                "brand:document.title.startsWith('MACLOURIER | МАКЛЮРЬЕР') && document.querySelector('.brand-cap img').naturalWidth>0,"+
                "home:!!document.querySelector('#view-home.active'),ready:document.readyState==='complete',"+
                "noSmoke:!window.__smoke,clean:!remote.account && !remote.connected && !uiSettings.discord,"+
                "version:document.querySelector('#releaseLabel').textContent==='4.2.3',"+
                "loginReady:!document.querySelector('#spotifyConnectBtn').disabled})");
            File.WriteAllText(Path.Combine(temporary,"startup.json"),result);
            if(Environment.GetEnvironmentVariable("MACLOURIER_TEST_SNAPSHOT")=="1"){
                using(var output=File.OpenWrite(Path.Combine(temporary,"startup.png")))
                    await Core.CapturePreviewAsync(CoreWebView2CapturePreviewImageFormat.Png, output);
            }
            VerifyWindowFrame();
            Close();
        } catch (Exception ex) { Fail(ex.ToString()); }
    }
    // Called only from the transparent, isolated startup-check host.
    void VerifyWindowFrame() {
        bool rounded=HasRoundedNativeFrame(), thinRim=Padding.Left==Scaled(Rim);
        bool unzoomedHost=Math.Abs(view.ZoomFactor-1)<.001;
        var normal=Size;
        var radius=clippedRadius;
        Width+=Scaled(20); RefreshWindowFrame();
        bool resized=Size!=normal && clippedSize==Size && HasRoundedNativeFrame();
        Size=normal;
        WindowState=FormWindowState.Maximized; RefreshWindowFrame();
        bool maximized=WindowState==FormWindowState.Maximized && clippedRadius==0 && !HasRoundedNativeFrame() && Padding.Left==0;
        WindowState=FormWindowState.Normal; RefreshWindowFrame();
        WindowCommand(new Dictionary<string,object>{{"action","fullscreen"}});
        bool immersive=fullscreen && clippedRadius==0 && !HasRoundedNativeFrame() && Padding.Left==0;
        WindowCommand(new Dictionary<string,object>{{"action","fullscreen"}});
        ToggleMini("");RefreshWindowFrame();
        bool compositor=systemCorners;
        unzoomedHost=unzoomedHost && Math.Abs(view.ZoomFactor-1)<.001;
        bool compact=mini && clippedRadius==Scaled(8) && Padding.Left==Scaled(1) &&
            (compositor ? !HasRoundedNativeFrame() : HasRoundedNativeFrame());
        ToggleMini("");RefreshWindowFrame();
        bool restored=!mini && !fullscreen && WindowState==FormWindowState.Normal &&
            Size==normal && clippedRadius==radius && HasRoundedNativeFrame();
        File.WriteAllText(Path.Combine(temporary,"window-frame.json"),
            json.Serialize(new { rounded, thinRim, resized, maximized, immersive, compact, compositor, restored, unzoomedHost,
                width=Width,height=Height,rim=Padding.Left,radius=clippedRadius }));
    }
    async void Check(object sender,CoreWebView2NavigationCompletedEventArgs e) {
        try {
            if (!e.IsSuccess) throw new InvalidOperationException(e.WebErrorStatus.ToString());
            // Hidden WebViews can coalesce frames. Sample the logo only in the isolated UI check.
            if (!restartCheck && !previewCheck) {
                await Core.ExecuteScriptAsync("window.logoFrames=document.querySelector('#launch')?.getAnimations({subtree:true})||[];"+
                    "for(const a of logoFrames){a.pause();a.currentTime=165}");
                using (var output=File.OpenWrite(Path.Combine(temporary,"launch.png")))
                    await Core.CapturePreviewAsync(CoreWebView2CapturePreviewImageFormat.Png, output);
                await Core.ExecuteScriptAsync("for(const a of logoFrames)a.play()");
            }
            await Task.Delay(400);
            await Core.ExecuteScriptAsync(File.ReadAllText(Path.Combine(assets,"smoke.js")));
            if (restartCheck) {
                string saved=await Core.ExecuteScriptAsync("({assertions:testRestart(),errors:window.__errors})");
                File.WriteAllText(Path.Combine(temporary,"restart.json"),saved);
                Close();
                return;
            }
            foreach (int width in new [] {1320,980,660}) {
                ClientSize=new Size(width+2*Rim, Math.Min(830,Screen.PrimaryScreen.WorkingArea.Height-80)+2*Rim);
                await Task.Delay(400);
                foreach (string screen in new [] {"home","search","library","liked","artists","local","history","album","playlist","services","spotify","find"}) {
                    string result=await Core.ExecuteScriptAsync("window.testScreen && testScreen('"+screen+"')");
                    File.AppendAllText(Path.Combine(temporary,"layout.jsonl"),result+"\n");
                    if (screen!="home" && screen!="services") continue;
                    await Task.Delay(480);
                    using (var output=File.OpenWrite(Path.Combine(temporary,screen+width+".png")))
                        await Core.CapturePreviewAsync(CoreWebView2CapturePreviewImageFormat.Png, output);
                }
            }
            await Core.ExecuteScriptAsync("window.testPlayback && testPlayback()");
            for (int i=0;i<(previewCheck?610:155);i++) {
                await Task.Delay(200);
                if (await Core.ExecuteScriptAsync("!!window.smokeDone")=="true") break;
            }
            {
                ClientSize=new Size(1192,800);
                string[] screens=previewCheck ? new [] {"artistLong","preview","imported","album"} : new [] {"mix","track","appearance","accent","gold","indigo","rose","silver","leaf","jade","violet","cyan","crimson","amber","artist","equalizer","fallback","waveSettings","audioOutput","library","albumDetail","searchLocal","searchResume","pausedSeek","motionDock","motionFlight","motionExpanded","motionQueue","motionQueueLight","homeNoMix","shelf","sleeves","spotify","finder","queue","lyrics","lyricsSmall","compact","recent","recentRows"};
                foreach(var screen in screens) {
                    if (screen=="lyricsSmall") ClientSize=new Size(660,526);
                    if (screen=="recent") {
                        ClientSize=new Size(1840,840);
                        await Task.Delay(320);
                    }
                    await Core.ExecuteScriptAsync("window.testVisual && testVisual('"+screen+"')");
                    await Task.Delay(540);
                    using(var output=File.OpenWrite(Path.Combine(temporary,screen+".png")))
                        await Core.CapturePreviewAsync(CoreWebView2CapturePreviewImageFormat.Png, output);
                }
            }
            if (!previewCheck) {
                await Core.ExecuteScriptAsync("Studio.windowAction('mini')");
                for(int i=0;i<15;i++) {
                    if(await Core.ExecuteScriptAsync("document.body.classList.contains('mini-mode')")=="true")break;
                    await Task.Delay(60);
                }
                await Task.Delay(320);
                using (var output=File.OpenWrite(Path.Combine(temporary,"mini.png")))
                    await Core.CapturePreviewAsync(CoreWebView2CapturePreviewImageFormat.Png, output);
                await Core.ExecuteScriptAsync("Studio.windowAction('mini')");
            }
            await Core.ExecuteScriptAsync("prepareRestart()");
            await Task.Delay(320);
            string report=await Core.ExecuteScriptAsync("({done:window.smokeDone, assertions:window.smokeResults, launch:window.__launch, errors:window.__errors, zoom:window.zoomMetrics, signal:window.signalMetrics, artist:window.artistMetrics})");
            File.WriteAllText(Path.Combine(temporary,"report.json"),report);
            Close();
        } catch (Exception ex) { Fail(ex.ToString()); }
    }
    [System.Runtime.InteropServices.DllImport("user32.dll")] static extern bool SetProcessDPIAware();
    [STAThread] public static void Main(string[] args) {
        if (args.Length==0) return;
        SetProcessDPIAware();
        // A GUI process with redirected pipes has no console code page.
        var encoding = new UTF8Encoding(false);
        Console.SetIn(new StreamReader(Console.OpenStandardInput(),encoding));
        Console.SetOut(new StreamWriter(Console.OpenStandardOutput(),encoding) { AutoFlush=true });
        ServicePointManager.SecurityProtocol=SecurityProtocolType.Tls12;
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        if(args.Length>1) { Application.Run(new PlayerHost(args)); return; }
        bool first;
        using(var reopen=new EventWaitHandle(false,EventResetMode.AutoReset,@"Local\JIRSQUADPlayer.Reopen",out first)) {
            if(!first){reopen.Set();return;}
            using(var player=new PlayerHost(args)) {
                var handle=player.Handle;
                var listener=ThreadPool.RegisterWaitForSingleObject(reopen,delegate {
                    try { player.BeginInvoke(new Action(player.RestorePlayer)); }
                    catch(InvalidOperationException) {}
                },null,Timeout.Infinite,false);
                try { Application.Run(player); }
                finally { listener.Unregister(null); }
            }
        }
    }
}
