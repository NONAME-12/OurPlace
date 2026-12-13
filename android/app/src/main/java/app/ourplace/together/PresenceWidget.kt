package app.ourplace.together

import android.app.PendingIntent
import android.appwidget.*
import android.content.*
import android.net.Uri
import android.os.Bundle
import android.widget.RemoteViews
import androidx.work.*
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.text.DateFormat
import java.util.Date
import java.util.concurrent.TimeUnit

class PresenceWidget : AppWidgetProvider() {
    companion object {
        private const val name="ourplace.widget"
        fun prefs(ctx:Context)=ctx.getSharedPreferences(name,Context.MODE_PRIVATE)
        fun configure(ctx:Context,url:String,token:String) {
            val edit=prefs(ctx).edit().clear()
            if(url.startsWith("https://") && token.isNotEmpty())edit.putString("url",url).putString("token",token)
            edit.apply()
            WorkManager.getInstance(ctx).cancelUniqueWork(name)
            render(ctx)
            schedule(ctx)
        }
        fun schedule(ctx:Context) {
            if(prefs(ctx).contains("token") && ids(ctx).isNotEmpty()){
                val refresh=PeriodicWorkRequest.Builder(WidgetRefresh::class.java,30,TimeUnit.MINUTES)
                    .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build()).build()
                WorkManager.getInstance(ctx).enqueueUniquePeriodicWork(name,ExistingPeriodicWorkPolicy.KEEP,refresh)
            }
        }
        private fun ids(ctx:Context)=AppWidgetManager.getInstance(ctx).getAppWidgetIds(ComponentName(ctx,PresenceWidget::class.java))
        fun save(ctx:Context,obj:JSONObject){
            if(!prefs(ctx).contains("token"))return
            prefs(ctx).edit().putString("snapshot",obj.toString()).apply()
            render(ctx)
        }
        fun render(ctx:Context){
            val data=JSONObject(prefs(ctx).getString("snapshot","{}")!!)
            val at=data.optLong("at")
            val stamp=if(at>0) DateFormat.getTimeInstance(DateFormat.SHORT).format(Date(at)) else "—"
            val manager=AppWidgetManager.getInstance(ctx)
            val launch=PendingIntent.getActivity(ctx,11,Intent(ctx,MainActivity::class.java)
                .setAction(Intent.ACTION_VIEW).setData(Uri.parse("ourplace://room")),PendingIntent.FLAG_IMMUTABLE)
            for(id in ids(ctx)){
                val compact=manager.getAppWidgetOptions(id).getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH)<215
                val v=RemoteViews(ctx.packageName,R.layout.presence)
                v.setOnClickPendingIntent(R.id.widget,launch)
                v.setTextViewText(R.id.brand,"OurPlace   "+data.optString("avatar","✦")+" "+data.optString("name",""))
                v.setTextViewText(R.id.state,data.optString("state","Откройте настройки виджета"))
                val since=data.optLong("since")
                val duration=if(since>0 && at>=since)" · "+((at-since)/60000)+" мин" else ""
                val detail=data.optString("status")
                v.setTextViewText(R.id.status,(if(!compact && detail.isNotBlank())detail+"\n" else "")+"Снимок на "+stamp+duration)
                manager.updateAppWidget(id,v)
            }
        }
    }
    override fun onUpdate(ctx:Context,m:AppWidgetManager,ids:IntArray){render(ctx);schedule(ctx)}
    override fun onAppWidgetOptionsChanged(ctx:Context,m:AppWidgetManager,id:Int,options:Bundle){render(ctx)}
    override fun onDisabled(ctx:Context){WorkManager.getInstance(ctx).cancelUniqueWork("ourplace.widget")}
}

class WidgetRefresh(ctx:Context,p:WorkerParameters):Worker(ctx,p){
    override fun doWork():Result {
        val ctx=applicationContext
        val prefs=PresenceWidget.prefs(ctx)
        val key=prefs.getString("token",null)?:return Result.success()
        val endpoint=prefs.getString("url",null)?:return Result.success()
        val c=URL(endpoint+"/api/widgets/presence").openConnection() as HttpURLConnection
        return try{
            c.instanceFollowRedirects=false
            c.connectTimeout=9000;c.readTimeout=9000
            c.requestMethod="POST"
            c.setRequestProperty("Authorization","Bearer "+key)
            val code=c.responseCode
            if(key==prefs.getString("token",null)){
                if(code==200)PresenceWidget.save(ctx,JSONObject(c.inputStream.bufferedReader().use{it.readText()}))
                if(code==401 || code==403)PresenceWidget.configure(ctx,"","")
            }
            Result.success()
        }catch(e:Exception){Result.success()}finally{c.disconnect()}
    }
}
