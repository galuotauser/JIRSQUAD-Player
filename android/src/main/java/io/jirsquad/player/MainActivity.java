package io.jirsquad.player;

import android.app.Activity;
import android.content.*;
import android.media.MediaMetadataRetriever;
import android.net.Uri;
import android.os.*;
import android.view.*;
import android.webkit.*;
import androidx.media3.common.*;
import androidx.media3.session.*;
import androidx.webkit.WebViewAssetLoader;
import com.google.common.util.concurrent.ListenableFuture;
import org.json.*;
import java.util.*;
import java.util.concurrent.*;

public final class MainActivity extends Activity {
    private final ExecutorService io = Executors.newFixedThreadPool(4);
    private final Handler ui = new Handler(Looper.getMainLooper());
    private final Map<String,Uri> files = new ConcurrentHashMap<>();
    private WebView web;
    private ListenableFuture<MediaController> future;
    private MediaController player;
    private int generation;
    private boolean ready;
    private float volume=1f;
    private JSONObject waiting;
    private ValueCallback<Uri[]> chooser;

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        web=new WebView(this);
        web.setBackgroundColor(0xff111315);
        android.widget.FrameLayout frame=new android.widget.FrameLayout(this);
        frame.addView(web);
        if(Build.VERSION.SDK_INT>=30) frame.setOnApplyWindowInsetsListener((v,insets)->{
            android.graphics.Insets edges=insets.getInsets(WindowInsets.Type.systemBars()|WindowInsets.Type.displayCutout()|WindowInsets.Type.ime());
            v.setPadding(edges.left,edges.top,edges.right,edges.bottom);
            return WindowInsets.CONSUMED;
        });
        setContentView(frame);
        WebSettings settings=web.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        WebViewAssetLoader assets=new WebViewAssetLoader.Builder().addPathHandler("/assets/",
            new WebViewAssetLoader.AssetsPathHandler(this)).build();
        web.setWebViewClient(new WebViewClient(){
            @Override public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest req) {
                Uri u=req.getUrl();
                if("appassets.androidplatform.net".equals(u.getHost()) && "https".equals(u.getScheme())){
                    WebResourceResponse response=assets.shouldInterceptRequest(u);
                    if(response!=null)return response;
                } else if("https".equals(u.getScheme()) && !req.isForMainFrame()
                        && req.getRequestHeaders().getOrDefault("Accept","").startsWith("image/")) return null;
                return new WebResourceResponse("text/plain","utf-8",null);
            }
            @Override public boolean shouldOverrideUrlLoading(WebView v,WebResourceRequest req) {
                if(req.hasGesture() && req.isForMainFrame() && "https".equals(req.getUrl().getScheme())){
                    try{startActivity(new Intent(Intent.ACTION_VIEW,req.getUrl()));}catch(ActivityNotFoundException ignored){}
                }
                return true;
            }
        });
        web.setWebChromeClient(new WebChromeClient(){
            @Override public boolean onShowFileChooser(WebView v,ValueCallback<Uri[]> cb,FileChooserParams params){
                if(chooser!=null)chooser.onReceiveValue(null);
                chooser=cb;
                startActivityForResult(new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*"),8);
                return true;
            }
        });
        web.addJavascriptInterface(new Bridge(),"Jirsquad");
        future=new MediaController.Builder(this,new SessionToken(this,new ComponentName(this,PlaybackService.class))).buildAsync();
        future.addListener(()->{
            try{
                player=future.get();
                player.setVolume(volume);
                player.addListener(new Player.Listener(){
                    @Override public void onPlaybackStateChanged(int s){
                        if(s==Player.STATE_READY&&!ready){ready=true;event("loadedmetadata");}
                        if(s==Player.STATE_ENDED)event("ended");
                        if(s==Player.STATE_BUFFERING)event("waiting");
                    }
                    @Override public void onIsPlayingChanged(boolean playing){event(playing?"playing":"pause");}
                    @Override public void onPlayerError(PlaybackException e){event("error");}
                });
                if(waiting!=null)command(waiting);
                tick.run();
            }catch(Exception e){if(!isDestroyed())js("toast('Ошибка запуска аудиоплеера')");}
        },ui::post);
        web.loadUrl("https://appassets.androidplatform.net/assets/index.html");
    }
    private void js(String script){
        ui.post(()->{if(!isDestroyed())web.evaluateJavascript(script,null);});
    }
    private void event(String name){
        if(player==null||player.getCurrentMediaItem()==null)return;
        if(!player.getCurrentMediaItem().mediaId.equals(String.valueOf(generation)))return;
        js("MobileAudio.update("+generation+",'"+name+"',"+player.getCurrentPosition()+","+player.getDuration()+")");
    }
    private final Runnable tick=new Runnable(){
        public void run(){
            if(player.isPlaying())event("timeupdate");
            ui.postDelayed(this,player.isPlaying()?350:900);
        }
    };
    public final class Bridge {
        @JavascriptInterface public void post(String message){
            try{
                JSONObject o=new JSONObject(message);
                if("request".equals(o.optString("op"))){
                    io.execute(()->{
                        int id=o.optInt("id");
                        try{ js("MobileAudio.reply("+id+","+Catalog.get(o)+",null)"); }
                        catch(Exception e){js("MobileAudio.reply("+id+",null,'Источник недоступен. Проверьте подключение.')");}
                    });
                }else ui.post(()->command(o));
            }catch(JSONException ignored){}
        }
    }
    private void command(JSONObject o){
        if(isDestroyed())return;
        String op=o.optString("op");
        if(op.equals("library")){io.execute(()->library(false));return;}
        if(op.equals("pick")){
            startActivityForResult(new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                .setType("audio/*").putExtra(Intent.EXTRA_ALLOW_MULTIPLE,true),7);return;
        }
        if(op.equals("volume"))volume=(float)o.optDouble("value",1);
        if(player==null){if(op.equals("prepare")||op.equals("stop"))waiting=o;return;}
        generation=o.optInt("generation");
        switch(op){
            case "prepare":
                String url=o.optString("url");
                Uri uri=files.get(url);
                if(uri==null && url.matches("https://api[.]audius[.]co/v1/tracks/[a-zA-Z0-9_-]+/stream[?]app_name=JIRSQUADPlayer"))
                    uri=Uri.parse(url);
                if(uri==null){js("MobileAudio.update("+generation+",'error',0,0)");return;}
                ready=false;
                player.setPlayWhenReady(false);
                player.setMediaItem(new MediaItem.Builder().setMediaId(String.valueOf(generation)).setUri(uri)
                    .setMediaMetadata(new MediaMetadata.Builder().setTitle(o.optString("title")).setArtist(o.optString("artist")).build()).build());
                player.prepare();break;
            case "play": player.play();break;
            case "pause": player.pause();break;
            case "stop": player.stop();player.clearMediaItems();break;
            case "seek": player.seekTo(o.optLong("ms"));break;
            case "volume": player.setVolume(volume);break;
        }
    }
    @Override protected void onActivityResult(int request,int result,Intent data){
        super.onActivityResult(request,result,data);
        if(request==8 && chooser!=null){
            chooser.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(result,data));chooser=null;return;
        }
        if(request!=7||result!=RESULT_OK||data==null)return;
        ClipData clips=data.getClipData();
        for(int i=0;i<(clips==null?1:clips.getItemCount());i++){
            Uri uri=clips==null?data.getData():clips.getItemAt(i).getUri();
            if(uri==null||!"content".equals(uri.getScheme()))continue;
            try{getContentResolver().takePersistableUriPermission(uri,Intent.FLAG_GRANT_READ_URI_PERMISSION);}
            catch(SecurityException e){js("toast('Не удалось сохранить доступ к файлу')");}
        }
        io.execute(()->library(true));
    }
    private synchronized void library(boolean added){
        JSONArray rows=new JSONArray();
        for(UriPermission permission:getContentResolver().getPersistedUriPermissions()){
            Uri uri=permission.getUri();
            MediaMetadataRetriever m=new MediaMetadataRetriever();
            try{
                m.setDataSource(this,uri);
                String title=m.extractMetadata(MediaMetadataRetriever.METADATA_KEY_TITLE);
                String artist=m.extractMetadata(MediaMetadataRetriever.METADATA_KEY_ARTIST);
                String id="local-"+UUID.nameUUIDFromBytes(uri.toString().getBytes("UTF-8"));
                if(title==null)title="Аудиофайл";
                try(android.database.Cursor c=getContentResolver().query(uri,new String[]{"_display_name"},null,null,null)){
                    if(m.extractMetadata(MediaMetadataRetriever.METADATA_KEY_TITLE)==null&&c!=null&&c.moveToFirst())title=c.getString(0);
                }
                files.put(id,uri);
                rows.put(new JSONObject().put("id",id).put("source","local").put("local",true).put("title",title)
                    .put("artist",artist==null?"Локальный файл":artist).put("preview",id).put("cover","app-icon.png")
                    .put("duration",Long.parseLong(m.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION))/1000.0));
            }catch(Exception ignored){}finally{try{m.release();}catch(Exception ignored){}}
        }
        js("MobileAudio.tracks("+rows+","+added+")");
    }
    @Override public void onBackPressed(){
        web.evaluateJavascript("window.MobileAudio && MobileAudio.back()",v->{if(!"true".equals(v))moveTaskToBack(true);});
    }
    @Override protected void onDestroy(){
        ui.removeCallbacksAndMessages(null);io.shutdownNow();
        if(future!=null)MediaController.releaseFuture(future);
        web.destroy();super.onDestroy();
    }
}
