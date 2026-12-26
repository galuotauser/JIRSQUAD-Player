package io.jirsquad.player;

import android.net.Uri;
import org.json.*;
import java.io.*;
import java.net.*;
import javax.net.ssl.HttpsURLConnection;

final class Catalog {
    private static String read(String url) throws IOException {
        HttpsURLConnection con=(HttpsURLConnection)new URL(url).openConnection();
        con.setConnectTimeout(6000);con.setReadTimeout(8000);
        con.setRequestProperty("User-Agent","JIRSQUADPlayer/4.2.2 (Android)");
        try(InputStream in=con.getInputStream();ByteArrayOutputStream data=new ByteArrayOutputStream()){
            byte[] buf=new byte[8192];
            for(int n;(n=in.read(buf))!=-1;){
                if(data.size()+n>2000000)throw new IOException();
                data.write(buf,0,n);
            }
            return data.toString("UTF-8");
        }finally{con.disconnect();}
    }
    static String get(JSONObject request) throws Exception {
        JSONObject args=request.getJSONObject("args");
        String q=Uri.encode(args.optString("query"));
        switch(request.getString("opName")){
            case "audio.trending":
            case "audio.search":
                String route=request.getString("opName").equals("audio.trending")?
                    "trending?limit=16&app_name=JIRSQUADPlayer":"search?limit=25&app_name=JIRSQUADPlayer&query="+q;
                JSONArray src=new JSONObject(read("https://api.audius.co/v1/tracks/"+route)).getJSONArray("data");
                JSONArray rows=new JSONArray();
                for(int i=0;i<src.length();i++){
                    JSONObject r=src.getJSONObject(i);
                    String id=r.optString("id");
                    if(!id.matches("[a-zA-Z0-9_-]{3,48}")||!r.optBoolean("is_streamable")||r.optBoolean("is_stream_gated",true)
                        ||r.optBoolean("is_unlisted",true)||r.optBoolean("is_delete")||r.optBoolean("is_hidden")
                        ||!r.isNull("stream_conditions")||r.optJSONObject("access")==null||!r.getJSONObject("access").optBoolean("stream"))continue;
                    JSONObject art=r.optJSONObject("artwork");
                    rows.put(new JSONObject().put("id","au"+id).put("source","audius").put("title",r.getString("title"))
                        .put("artist",r.getJSONObject("user").getString("name")).put("duration",r.getInt("duration"))
                        .put("cover",art==null?"":art.optString("480x480"))
                        .put("preview","https://api.audius.co/v1/tracks/"+id+"/stream?app_name=JIRSQUADPlayer"));
                }
                return rows.toString();
            case "lyrics.find":
                String endpoint="https://lrclib.net/api/get?track_name="+Uri.encode(args.optString("title"))+
                    "&artist_name="+Uri.encode(args.optString("artist"))+"&duration="+args.optInt("duration");
                JSONObject result=new JSONObject(read(endpoint));
                return new JSONObject().put("synced",result.optString("syncedLyrics","")).put("plain",result.optString("plainLyrics",""))
                    .put("source","LRCLIB").toString();
            case "catalog":
                String kind=args.optString("kind");
                String url=kind.equals("chart")?"https://api.deezer.com/chart/0/tracks?limit=16":
                    kind.equals("apple")?"https://itunes.apple.com/search?entity=song&limit=25&term="+q:
                    "https://api.deezer.com/search?limit=25&q="+q;
                return new JSONObject(read(url)).toString();
            default: throw new IOException();
        }
    }
}
