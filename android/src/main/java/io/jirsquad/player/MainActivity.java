package io.jirsquad.player;

import android.app.Activity;
import android.content.*;
import android.media.MediaMetadataRetriever;
import android.net.Uri;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import android.os.*;
import android.view.*;
import android.webkit.*;
import androidx.core.view.*;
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
    private volatile int safeTop;
    private final android.util.LruCache<String,byte[]> artworkCache=new android.util.LruCache<String,byte[]>(4096){
        @Override protected int sizeOf(String key,byte[] value){return 1+value.length/1024;}
    };
    private ListenableFuture<MediaController> future;
    private MediaController player;
    private int generation;
    private int queueStart;
    private boolean ready;
    private float volume=1f;
    private JSONObject waiting;
    private ValueCallback<Uri[]> chooser;

    static void immersive(Window window, View root) {
        WindowCompat.setDecorFitsSystemWindows(window,false);
        window.setStatusBarColor(0);
        window.setNavigationBarColor(0);
        if(Build.VERSION.SDK_INT>=29)window.setNavigationBarContrastEnforced(false);
        WindowInsetsControllerCompat controller=WindowCompat.getInsetsController(window,root);
        controller.setSystemBarsBehavior(WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
        controller.hide(WindowInsetsCompat.Type.systemBars());
    }
    @Override public void onWindowFocusChanged(boolean focused){
        super.onWindowFocusChanged(focused);
        if(focused && web!=null)immersive(getWindow(),web);
    }
    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        if(Build.VERSION.SDK_INT>=28){
            WindowManager.LayoutParams params=getWindow().getAttributes();
            params.layoutInDisplayCutoutMode=Build.VERSION.SDK_INT>=30
                ?WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_ALWAYS
                :WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
            getWindow().setAttributes(params);
        }
        web=new WebView(this);
        web.setBackgroundColor(0xff111315);
        android.widget.FrameLayout frame=new android.widget.FrameLayout(this);
        frame.addView(web);
        frame.setBackgroundColor(0xff111315);
        ViewCompat.setOnApplyWindowInsetsListener(frame,(v,insets)->{
            androidx.core.graphics.Insets edges=insets.getInsets(
                WindowInsetsCompat.Type.displayCutout() | WindowInsetsCompat.Type.ime());
            v.setPadding(edges.left,0,edges.right,edges.bottom);
            int top=(int)Math.ceil(edges.top/getResources().getDisplayMetrics().density);
            if(top!=safeTop){
                safeTop=top;
                js("document.documentElement.style.setProperty('--safe-top','"+top+"px')");
            }
            return WindowInsetsCompat.CONSUMED;
        });
        setContentView(frame);
        immersive(getWindow(),web);
        WebSettings settings=web.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        WebViewAssetLoader assets=new WebViewAssetLoader.Builder().addPathHandler("/covers/",this::artwork).addPathHandler("/assets/",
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
                // The app shell must never hand a track tap to a browser.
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
        web.addJavascriptInterface(new Bridge(),"Maclourier");
        future=new MediaController.Builder(this,new SessionToken(this,new ComponentName(this,PlaybackService.class))).buildAsync();
        future.addListener(()->{
            try{
                player=future.get();
                player.setVolume(volume);
                player.addListener(new Player.Listener(){
                    @Override public void onMediaItemTransition(MediaItem item,int reason){
                        if(item==null||reason==Player.MEDIA_ITEM_TRANSITION_REASON_PLAYLIST_CHANGED
                            ||!item.mediaId.startsWith(generation+":"))return;
                        int index=player.getCurrentMediaItemIndex();
                        js("MobileAudio.transition("+generation+","+(queueStart+index)+","+index+","
                            +player.getCurrentPosition()+","+player.getDuration()+")");
                    }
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
        // History can request artwork before the metadata scan returns.
        io.execute(()->{
            for(UriPermission permission:getContentResolver().getPersistedUriPermissions()){
                Uri uri=permission.getUri();
                if(permission.isReadPermission())files.put(localId(uri),uri);
            }
            ui.post(()->{if(!isDestroyed())web.loadUrl("https://appassets.androidplatform.net/assets/index.html");});
        });
    }
    private void js(String script){
        ui.post(()->{if(!isDestroyed())web.evaluateJavascript(script,null);});
    }
    private void event(String name){
        if(player==null||player.getCurrentMediaItem()==null)return;
        if(!player.getCurrentMediaItem().mediaId.startsWith(generation+":"))return;
        js("MobileAudio.update("+generation+",'"+name+"',"+player.getCurrentPosition()+","+player.getDuration()+")");
    }
    private final Runnable tick=new Runnable(){
        public void run(){
            if(player.isPlaying())event("timeupdate");
            ui.postDelayed(this,player.isPlaying()?350:900);
        }
    };
    public final class Bridge {
        @JavascriptInterface public int topInset(){return safeTop;}
        @JavascriptInterface public void post(String message){
            try{
                JSONObject o=new JSONObject(message);
                if("request".equals(o.optString("op"))){
                    io.execute(()->{
                        int id=o.optInt("id");
                        try{ js("MobileAudio.reply("+id+","+Catalog.get(o)+",null)"); }
                        catch(Exception e){
                            JSONObject args=o.optJSONObject("args");
                            String kind=args==null?"":args.optString("kind");
                            String reason=e instanceof Catalog.HttpFailure?"HTTP "+((Catalog.HttpFailure)e).status:e.getClass().getSimpleName();
                            android.util.Log.w("MaclourierCatalog",o.optString("opName")+" "+kind+" "+reason);
                            String errorText=e instanceof java.net.SocketTimeoutException?"Источник не ответил вовремя":
                                e instanceof Catalog.HttpFailure?"Сервис отклонил запрос ("+reason+")":
                                e instanceof org.json.JSONException?"Формат ответа сервиса изменился":"Не удалось подключиться к сервису";
                            js("MobileAudio.reply("+id+",null,"+JSONObject.quote(errorText)+")");
                        }
                    });
                }else ui.post(()->command(o));
            }catch(JSONException ignored){}
        }
    }
    private void setQueue(JSONObject o,boolean prepare){
        JSONArray rows=o.optJSONArray("items");
        int index=o.optInt("index",-1);
        if(rows==null||index<0||index>=rows.length())return;
        List<MediaItem> items=new ArrayList<>(rows.length());
        for(int i=0;i<rows.length();i++){
            JSONObject row=rows.optJSONObject(i);
            if(row==null)return;
            String url=row.optString("url");
            Uri uri=files.get(url);
            if(uri==null && url.matches("https://api[.]audius[.]co/v1/tracks/[a-zA-Z0-9_-]+/stream[?]app_name=(?:MACLOURIER|JIRSQUADPlayer)"))
                uri=Uri.parse(url);
            if(uri==null){js("MobileAudio.update("+generation+",'error',0,0)");return;}
            items.add(new MediaItem.Builder().setMediaId(generation+":"+url).setUri(uri)
                .setMediaMetadata(new MediaMetadata.Builder().setTitle(row.optString("title")).setArtist(row.optString("artist")).build()).build());
        }
        queueStart=o.optInt("first");
        if(prepare){
            ready=false;
            player.setPlayWhenReady(false);
            player.setMediaItems(items,index,0);
            player.prepare();
        }else{
            MediaItem active=player.getCurrentMediaItem();
            if(active==null||!active.mediaId.equals(items.get(index).mediaId))return;
            int current=player.getCurrentMediaItemIndex();
            player.replaceMediaItems(current+1,player.getMediaItemCount(),items.subList(index+1,items.size()));
            player.replaceMediaItems(0,current,items.subList(0,index));
        }
        player.setShuffleModeEnabled(o.optBoolean("shuffle"));
        int repeat=o.optInt("repeat");
        player.setRepeatMode(repeat==2?Player.REPEAT_MODE_ONE:repeat==1?Player.REPEAT_MODE_ALL:Player.REPEAT_MODE_OFF);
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
        if(op.equals("prepare")||op.equals("stop"))generation=o.optInt("generation");
        else if(o.optInt("generation")!=generation)return;
        switch(op){
            case "prepare": setQueue(o,true);break;
            case "queue": setQueue(o,false);break;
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
    private static String localId(Uri uri){
        return "local-"+UUID.nameUUIDFromBytes(uri.toString().getBytes(java.nio.charset.StandardCharsets.UTF_8));
    }
    // Called off the UI thread, only for artwork requested by the WebView.
    private WebResourceResponse artwork(String id){
        Uri uri=files.get(id);
        if(uri==null)return null;
        byte[] cached=artworkCache.get(id);
        if(cached!=null)return new WebResourceResponse("image/jpeg",null,new ByteArrayInputStream(cached));
        MediaMetadataRetriever metadata=new MediaMetadataRetriever();
        try{
            metadata.setDataSource(this,uri);
            byte[] data=metadata.getEmbeddedPicture();
            if(data==null)return null;
            BitmapFactory.Options options=new BitmapFactory.Options();
            options.inJustDecodeBounds=true;
            BitmapFactory.decodeByteArray(data,0,data.length,options);
            int size=Math.max(options.outWidth,options.outHeight);
            if(size<=0)return null;
            options.inJustDecodeBounds=false;
            options.inSampleSize=1;
            while(size/options.inSampleSize>960)options.inSampleSize*=2;
            Bitmap cover=BitmapFactory.decodeByteArray(data,0,data.length,options);
            if(cover==null)return null;
            ByteArrayOutputStream out=new ByteArrayOutputStream();
            try{
                if(!cover.compress(Bitmap.CompressFormat.JPEG,88,out))return null;
            }finally{cover.recycle();}
            byte[] jpeg=out.toByteArray();
            artworkCache.put(id,jpeg);
            return new WebResourceResponse("image/jpeg",null,new ByteArrayInputStream(jpeg));
        }catch(Exception ignored){return null;}
        finally{try{metadata.release();}catch(Exception ignored){}}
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
                String id=localId(uri);
                if(title==null)title="Аудиофайл";
                try(android.database.Cursor c=getContentResolver().query(uri,new String[]{"_display_name"},null,null,null)){
                    if(m.extractMetadata(MediaMetadataRetriever.METADATA_KEY_TITLE)==null&&c!=null&&c.moveToFirst())title=c.getString(0);
                }
                files.put(id,uri);
                rows.put(new JSONObject().put("id",id).put("source","local").put("local",true).put("title",title)
                    .put("artist",artist==null?"Локальный файл":artist).put("preview",id).put("cover","/covers/"+id)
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
