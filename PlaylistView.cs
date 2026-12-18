// Read only track labels displayed by a public playlist that renders in JS.
// Separate, ephemeral InPrivate profile; no player bridge, sign-in or cookies
// from other windows. A challenge or an account gate ends the attempt.
using System;
using System.Collections.Generic;
using System.Web.Script.Serialization;
using System.Threading.Tasks;
using System.Windows.Forms;
using System.Drawing;
using System.Text.RegularExpressions;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

internal static class PlaylistView {

    static string Source(string url) {
        Uri site;
        if (url==null || url.Length>2048 || !Uri.TryCreate(url,UriKind.Absolute,out site) ||
            site.Scheme!="https" || !site.IsDefaultPort || site.UserInfo.Length!=0) return "";
        if (Regex.IsMatch(site.IdnHost,@"^music\.yandex\.(ru|by|kz|uz|com|com\.tr)$") &&
            Regex.IsMatch(site.AbsolutePath,@"^/(users/[^/]+/playlists/|playlists/|album/)[\w.-]+/?$")) return "yandex";
        if (Regex.IsMatch(site.IdnHost,@"^(m\.|music\.|www\.)?vk\.(ru|com)$") &&
            (Regex.IsMatch(site.AbsolutePath,@"^/(music/playlist/|audio_playlist|playlist/)-?\d+_\d+(_[\w-]+)?/?$") ||
             (site.AbsolutePath=="/music" && Regex.IsMatch(site.Query,@"^\?z=audio_playlist-?\d+_\d+")))) return "vk";
        return "";
    }

    // Public labels and canonical track paths only. No account data or media URLs.
    const string Collect=@"(() => {
      const text=(node)=>node?.innerText?.replace(/\s+/g,' ').trim().slice(0,200)||'';
      const tracks=[];
      const cards=[...document.querySelectorAll('.audio_row, [class*=CommonTrack_root], [class*=AudioRow__root], .d-track')];
      const pick=(root,list)=>list.map(sel=>text(root.querySelector(sel))).find(Boolean)||'';
      for(const row of cards.slice(0,1500)){
        const title=pick(row,['.audio_row__title_inner','.audio_row__title','[class*=Meta_title__]','[class*=AudioRow__title]','.d-track__title','a[href*=""/track/""]']);
        const artist=pick(row,['.audio_row__performers','[class*=Meta_artists__]','[class*=AudioRow__performer]','.d-track__artists','a[href^=""/artist/""]']);
        const link=row.querySelector('a[href*=""/track/""],a[href^=""/audio""]');
        const candidate=link?.pathname||'';
        const path=/^\/(?:(?:album\/\d+\/)?track\/\d+|audio-?\d+_\d+)$/.test(candidate)?candidate:'';
        if(artist && title) tracks.push({title,artist,path});
      }
      const root=document.querySelector('[class*=PageHeaderTitle_title],.audio_pl_snippet__title,.audio_pl__title,h1');
      const name=text(root)||document.title.slice(0,200);
      const blocked=!!document.querySelector('input[type=password],iframe[src*=captcha],.BadBrowser__title');
      let atEnd=false;
      if(cards.length && !blocked){
        let s=cards[0].parentElement;
        while(s && (s.scrollHeight<=s.clientHeight+3 || !/auto|scroll/.test(getComputedStyle(s).overflowY)))s=s.parentElement;
        s=s||document.scrollingElement;
        atEnd=s.scrollTop+s.clientHeight>=s.scrollHeight-4;
        s.scrollTop+=Math.max(180,Math.floor(s.clientHeight*.65));
      }
      return {tracks,name,atEnd,blocked};
    })()";

    public class Song {public string title;public string artist;public string path;}
    public class Frame {public List<Song> tracks;public string name;public bool atEnd;public bool blocked;}

    public static async Task<object> Read(Form owner, CoreWebView2Environment env, string url, int total) {
        string platform=Source(url);
        if (platform=="") throw new ArgumentException();
        var rows=new List<Song>(); var keys=new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        var codec=new JavaScriptSerializer();
        string title="";
        bool ended=false;
        using(var pane=new WebView2()) {
            pane.Size=new Size(1100,850);pane.TabStop=false;
            pane.Location=new Point(-1150,0);
            owner.Controls.Add(pane);pane.SendToBack();
            var options=env.CreateCoreWebView2ControllerOptions();
            options.ProfileName="PlaylistLabels";
            options.IsInPrivateModeEnabled=true;
            await pane.EnsureCoreWebView2Async(env,options);
            var browser=pane.CoreWebView2;
            if(!browser.Profile.IsInPrivateModeEnabled) throw new InvalidOperationException();
            browser.IsMuted=true;
            browser.Settings.IsWebMessageEnabled=false;
            browser.Settings.AreHostObjectsAllowed=false;
            browser.Settings.AreDefaultScriptDialogsEnabled=false;
            browser.Settings.IsPasswordAutosaveEnabled=false;
            browser.Settings.IsGeneralAutofillEnabled=false;
            browser.NewWindowRequested+=(s,e)=>e.Handled=true;
            browser.DownloadStarting+=(s,e)=>e.Cancel=true;
            browser.PermissionRequested+=(s,e)=>e.State=CoreWebView2PermissionState.Deny;
            var ready=new TaskCompletionSource<bool>();
            browser.NavigationStarting+=(s,e)=>{
                if (Source(e.Uri)!=platform) {e.Cancel=true;ready.TrySetResult(false);}
            };
            browser.NavigationCompleted+=(s,e)=>ready.TrySetResult(e.IsSuccess);
            browser.Navigate(url);
            if(await Task.WhenAny(ready.Task,Task.Delay(14500))!=ready.Task || !ready.Task.Result)
                throw new InvalidOperationException();
            int stalled=0;
            for(int i=0;i<78 && rows.Count<1500 && !owner.IsDisposed;i++){
                await Task.Delay(i==0?750:310);
                if(pane.IsDisposed || Source(browser.Source)!=platform)break;
                var frame=codec.Deserialize<Frame>(await browser.ExecuteScriptAsync(Collect));
                if(frame==null || (frame.blocked && rows.Count==0 && frame.tracks.Count==0)) break;
                if(String.IsNullOrEmpty(title))title=frame.name;
                int before=rows.Count;
                foreach(var t in frame.tracks) {
                    if(rows.Count>=1500 || String.IsNullOrWhiteSpace(t.artist) || String.IsNullOrWhiteSpace(t.title)) continue;
                    if(keys.Add(t.title+"\n"+t.artist))rows.Add(t);
                }
                if(total>0 && rows.Count>=total){ended=true;break;}
                stalled=rows.Count==before?stalled+1:0;
                if(frame.atEnd && stalled>=3){ended=true;break;}
                if(stalled>=14)break;
            }
        }
        if(rows.Count==0) throw new InvalidOperationException();
        return new {name=title,tracks=rows,platform=platform,partial=!ended || (total>0 && rows.Count<total)};
    }
}
