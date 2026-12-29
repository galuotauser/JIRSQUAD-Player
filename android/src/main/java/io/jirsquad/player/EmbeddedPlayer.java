package io.jirsquad.player;

import android.app.*;
import android.view.*;
import android.webkit.*;
import android.widget.*;
import java.io.*;
import org.json.JSONObject;

// Remote frames never share the WebView that exposes the local library bridge.
final class EmbeddedPlayer extends Dialog {
    private final WebView view;
    EmbeddedPlayer(Activity owner,String track,Runnable fallback) throws IOException {
        super(owner,android.R.style.Theme_Material_NoActionBar);
        if(!track.matches("[a-zA-Z0-9_-]{11}|https://soundcloud[.]com/[a-zA-Z0-9_-]+/[a-zA-Z0-9_-]+"))
            throw new IOException("Invalid track");
        StringBuilder html=new StringBuilder();
        try(BufferedReader in=new BufferedReader(new InputStreamReader(owner.getAssets().open("embed.html"),"UTF-8"))){
            for(String line;(line=in.readLine())!=null;)html.append(line).append('\n');
        }
        LinearLayout layout=new LinearLayout(owner);
        layout.setOrientation(LinearLayout.VERTICAL);
        layout.setGravity(Gravity.CENTER);
        layout.setBackgroundColor(0xff111315);
        Button close=new Button(owner);
        close.setText("Вернуться в плеер");
        close.setOnClickListener(v->dismiss());
        layout.addView(close);
        view=new WebView(owner);
        view.setBackgroundColor(0xff111315);
        view.getSettings().setAllowFileAccess(false);
        view.getSettings().setAllowContentAccess(false);
        view.getSettings().setJavaScriptEnabled(true);
        view.getSettings().setDomStorageEnabled(true);
        view.setWebViewClient(new WebViewClient(){
            @Override public boolean shouldOverrideUrlLoading(WebView w,WebResourceRequest r){
                if(!r.isForMainFrame())return !"https".equals(r.getUrl().getScheme());
                return true;
            }
        });
        view.setWebChromeClient(new WebChromeClient(){
            @Override public void onReceivedTitle(WebView w,String title){
                if(isShowing()&&"unavailable".equals(title)){dismiss();fallback.run();}
            }
        });
        layout.addView(view,-1,Math.round(250*owner.getResources().getDisplayMetrics().density));
        Button match=new Button(owner);
        match.setText("Найти запись на телефоне или в Audius");
        match.setOnClickListener(v->{dismiss();fallback.run();});
        layout.addView(match);
        setContentView(layout);
        setOnShowListener(d->MainActivity.immersive(getWindow(),layout));
        setOnDismissListener(d->{layout.removeView(view);view.destroy();});
        view.loadDataWithBaseURL("https://"+owner.getPackageName()+"/",
            html.toString().replace("__TRACK__",JSONObject.quote(track)),"text/html","UTF-8",null);
    }
}
