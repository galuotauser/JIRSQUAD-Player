package io.jirsquad.player;

import android.net.Uri;
import org.json.*;
import java.io.*;
import java.net.*;
import javax.net.ssl.HttpsURLConnection;

final class Catalog {
    static final class HttpFailure extends IOException {
        final int status;
        HttpFailure(int status){this.status=status;}
    }
    private static String read(String url) throws IOException {
        return read(url,null);
    }
    private static String read(String url,JSONObject body) throws IOException {
        HttpsURLConnection con=(HttpsURLConnection)new URL(url).openConnection();
        con.setConnectTimeout(6000);con.setReadTimeout(8000);
        con.setRequestProperty("User-Agent","JIRSQUADPlayer/4.2.2 (Android)");
        try {
        if(body!=null){
            con.setDoOutput(true);
            con.setRequestProperty("Content-Type","application/json");
            try(OutputStream out=con.getOutputStream()){out.write(body.toString().getBytes("UTF-8"));}
        }
        int status=con.getResponseCode();
        if(status>=400)throw new HttpFailure(status);
        try(InputStream in=con.getInputStream();ByteArrayOutputStream data=new ByteArrayOutputStream()){
            byte[] buf=new byte[8192];
            for(int n;(n=in.read(buf))!=-1;){
                if(data.size()+n>2000000)throw new IOException();
                data.write(buf,0,n);
            }
            return data.toString("UTF-8");
        }
        }finally{con.disconnect();}
    }
    private static void collect(Object node,boolean music,JSONArray rows) throws JSONException {
        if(rows.length()>=20)return;
        if(node instanceof JSONArray){
            JSONArray array=(JSONArray)node;
            for(int i=0;i<array.length();i++)collect(array.get(i),music,rows);
        }else if(node instanceof JSONObject){
            JSONObject obj=(JSONObject)node;
            JSONObject item=obj.optJSONObject(music?"musicResponsiveListItemRenderer":"videoRenderer");
            if(item==null){
                java.util.Iterator<String> keys=obj.keys();
                while(keys.hasNext())collect(obj.get(keys.next()),music,rows);
                return;
            }
            try{
                String id=music?item.getJSONObject("playlistItemData").getString("videoId"):item.getString("videoId");
                if(!id.matches("[a-zA-Z0-9_-]{11}"))return;
                JSONArray cols=item.optJSONArray("flexColumns");
                JSONObject title=music?column(cols,0):item.getJSONObject("title");
                JSONObject artist=music?column(cols,1):item.getJSONObject("ownerText");
                rows.put(new JSONObject().put("id",id).put("title",first(title)).put("artist",first(artist)));
            }catch(JSONException ignored){ /* Skip unsupported cards. */ }
        }
    }
    private static JSONObject column(JSONArray columns,int i) throws JSONException {
        return columns.getJSONObject(i).getJSONObject("musicResponsiveListItemFlexColumnRenderer").getJSONObject("text");
    }
    private static String first(JSONObject field) throws JSONException {
        return field.getJSONArray("runs").getJSONObject(0).getString("text");
    }
    private static String videos(boolean music,String query) throws Exception {
        JSONObject client=new JSONObject().put("clientName",music?"WEB_REMIX":"WEB")
            .put("clientVersion",music?"1.20250101.01.00":"2.20250101.00.00").put("hl","en").put("gl","US");
        JSONObject body=new JSONObject().put("context",new JSONObject().put("client",client))
            .put("query",query).put("params",music?"EgWKAQIIAWoMEA4QChADEAQQCRAF":"EgIQAQ==");
        String host=music?"music.youtube.com":"www.youtube.com";
        JSONObject data=new JSONObject(read("https://"+host+"/youtubei/v1/search?prettyPrint=false",body));
        JSONArray rows=new JSONArray();
        collect(data.getJSONObject("contents"),music,rows);
        return rows.toString();
    }
    private static String soundCloud(String q) throws Exception {
        String html=read("https://m.soundcloud.com/search/sounds?q="+q);
        int marker=html.indexOf("id=\"__NEXT_DATA__\"");
        int start=html.indexOf('>',marker)+1,end=html.indexOf("</script>",start);
        if(marker<0||start<=0||end<=start)throw new IOException();
        JSONObject entities=new JSONObject(html.substring(start,end)).getJSONObject("props")
            .getJSONObject("pageProps").getJSONObject("initialStoreState").getJSONObject("entities");
        JSONObject tracks=entities.getJSONObject("tracks"),users=entities.getJSONObject("users");
        JSONArray rows=new JSONArray();
        java.util.Iterator<String> keys=tracks.keys();
        while(keys.hasNext()&&rows.length()<20){
            JSONObject row=tracks.getJSONObject(keys.next()).optJSONObject("data");
            if(row==null||!"public".equals(row.optString("sharing")))continue;
            JSONObject account=users.optJSONObject(row.optString("user"));
            JSONObject artist=account==null?null:account.optJSONObject("data");
            if(artist==null||!row.optString("permalink_url").startsWith("https://soundcloud.com/"))continue;
            rows.put(new JSONObject().put("title",row.getString("title")).put("artist",artist.getString("username"))
                .put("duration",row.optLong("duration")/1000).put("cover",row.optString("artwork_url",""))
                .put("external",new JSONObject().put("soundcloud",row.getString("permalink_url"))));
        }
        return rows.toString();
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
                JSONObject result;
                try{result=new JSONObject(read(endpoint));}
                catch(HttpFailure e){if(e.status==404)return "null";throw e;}
                return new JSONObject().put("synced",result.optString("syncedLyrics","")).put("plain",result.optString("plainLyrics",""))
                    .put("source","LRCLIB").toString();
            case "catalog":
                String kind=args.optString("kind");
                if(kind.equals("soundcloud"))return soundCloud(q);
                if(kind.equals("ytmusic")||kind.equals("youtube"))return videos(kind.equals("ytmusic"),args.getString("query"));
                String url=kind.equals("chart")?"https://api.deezer.com/chart/0/tracks?limit=16":
                    kind.equals("apple")?"https://itunes.apple.com/search?entity=song&limit=25&term="+q:
                    "https://api.deezer.com/search?limit=25&q="+q;
                return new JSONObject(read(url)).toString();
            default: throw new IOException();
        }
    }
}
