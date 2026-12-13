package app.ourplace.together

import android.content.Intent
import androidx.core.content.ContextCompat
import com.getcapacitor.*
import com.getcapacitor.annotation.CapacitorPlugin
import java.lang.ref.WeakReference

@CapacitorPlugin(name="RoomNative")
class RoomPlugin : Plugin() {
    companion object {
        var current = WeakReference<RoomPlugin>(null)
    }
    private var visible = true
    override fun load() { current = WeakReference(this) }
    override fun handleOnResume() { visible = true }
    override fun handleOnPause() { visible = false }
    override fun handleOnDestroy() {
        current.clear()
        context.stopService(Intent(context, VoiceService::class.java))
    }
    fun action(value:String) {
        notifyListeners("control", JSObject().put("action",value),true)
    }
    @PluginMethod
    fun capabilities(call:PluginCall) {
        val hasFcm = context.resources.getIdentifier("google_app_id", "string", context.packageName) != 0
        call.resolve(JSObject().put("push",hasFcm))
    }
    @PluginMethod
    fun sync(call:PluginCall) {
        val info = call.getObject("info")
        if(info != null) PresenceWidget.save(context,info)
        activity.runOnUiThread {
            try {
                val intent = Intent(context, VoiceService::class.java)
                if (call.getBoolean("active",false) != true) context.stopService(intent)
                else if (visible || VoiceService.started) {
                    val mic = call.getBoolean("mic",false) == true
                    if (mic && !visible && !VoiceService.hasMic) {
                        call.reject("Вернитесь в комнату для включения микрофона")
                        return@runOnUiThread
                    }
                    intent.putExtra("mic",mic)
                        .putExtra("route",call.getString("route","auto"))
                        .putExtra("title",info?.optString("name") ?: "Партнёр")
                    ContextCompat.startForegroundService(context, intent)
                }
                call.resolve()
            } catch(e:Exception) { call.reject("Android ограничил работу звонка в фоне",e) }
        }
    }
    @PluginMethod
    fun widget(call:PluginCall) {
        PresenceWidget.configure(context,call.getString("url","")!!,call.getString("token","")!!)
        call.resolve()
    }
}
