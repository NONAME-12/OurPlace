package app.ourplace.together

import android.app.*
import android.content.Intent
import android.content.pm.ServiceInfo
import android.media.*
import android.os.*
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat

// WebRTC owns capture. This service never opens a microphone or creates a silent track.
class VoiceService : Service() {
    companion object {
        @Volatile var started=false
        @Volatile var hasMic=false
        const val channel="room_voice"
    }
    private val audio by lazy { getSystemService(AudioManager::class.java) }
    private var oldMode=AudioManager.MODE_NORMAL
    private var previousRoute=""
    private var request: AudioFocusRequest?=null
    private val focus = AudioManager.OnAudioFocusChangeListener { change ->
        if(change==AudioManager.AUDIOFOCUS_LOSS || change==AudioManager.AUDIOFOCUS_LOSS_TRANSIENT)
            RoomPlugin.current.get()?.action("mute")
    }
    override fun onBind(i:Intent?)=null
    override fun onCreate(){
        super.onCreate()
        oldMode=audio.mode
        if(Build.VERSION.SDK_INT>=26) getSystemService(NotificationManager::class.java)
            .createNotificationChannel(NotificationChannel(channel,"Голосовая комната",NotificationManager.IMPORTANCE_LOW))
    }
    private fun control(name:String,id:Int) = PendingIntent.getService(this,id,
        Intent(this,VoiceService::class.java).setAction(name),PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
    private fun open() = PendingIntent.getActivity(this,5,Intent(this,MainActivity::class.java)
        .setAction(Intent.ACTION_VIEW).setData(android.net.Uri.parse("ourplace://room")),PendingIntent.FLAG_IMMUTABLE)
    @Suppress("DEPRECATION")
    private fun route(name:String){
        if(previousRoute==name)return
        previousRoute=name
        if(Build.VERSION.SDK_INT>=31) {
            if(name=="auto"){audio.clearCommunicationDevice();return}
            val selected=audio.availableCommunicationDevices.firstOrNull { device ->
                when(name) {
                    "bluetooth" -> device.type==AudioDeviceInfo.TYPE_BLUETOOTH_SCO || device.type==AudioDeviceInfo.TYPE_BLE_HEADSET
                    "speaker" -> device.type==AudioDeviceInfo.TYPE_BUILTIN_SPEAKER
                    else -> device.type==AudioDeviceInfo.TYPE_BUILTIN_EARPIECE
                }
            }
            if(selected==null || !audio.setCommunicationDevice(selected)){
                audio.clearCommunicationDevice()
                previousRoute=""
                RoomPlugin.current.get()?.action("route")
            }
        } else audio.isSpeakerphoneOn=name=="speaker"
    }
    @Suppress("DEPRECATION")
    override fun onStartCommand(i:Intent?,flags:Int,startId:Int):Int {
        if (i==null) {stopSelf();return START_NOT_STICKY}
        if (i.action!=null) {
            if(i.action=="mute" || i.action=="leave") RoomPlugin.current.get()?.action(i.action!!)
            if(i.action=="leave")stopSelf()
            return START_NOT_STICKY
        }
        val mic=i.getBooleanExtra("mic",false)
        val note=NotificationCompat.Builder(this,channel).setSmallIcon(R.drawable.orbit)
            .setContentTitle("OurPlace · "+i.getStringExtra("title"))
            .setContentText(if(mic) "В комнате · микрофон включён" else "В комнате · микрофон выключен")
            .setContentIntent(open()).setOngoing(true).setOnlyAlertOnce(true)
            .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
            .addAction(0,if(mic)"Выключить микрофон" else "К микрофону",if(mic)control("mute",1) else open())
            .addAction(0,"Выйти",control("leave",2)).build()
        var type=ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK
        if(mic && Build.VERSION.SDK_INT>=30)type=type or ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE
        try{
            ServiceCompat.startForeground(this,47,note,type)
            if(!started){
                if(Build.VERSION.SDK_INT>=26){
                    val req=AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT)
                        .setAudioAttributes(AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_VOICE_COMMUNICATION)
                            .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build())
                        .setOnAudioFocusChangeListener(focus).build()
                    request=req
                    audio.requestAudioFocus(req)
                }else audio.requestAudioFocus(focus,AudioManager.STREAM_VOICE_CALL,AudioManager.AUDIOFOCUS_GAIN_TRANSIENT)
                audio.mode=AudioManager.MODE_IN_COMMUNICATION
            }
            started=true
            hasMic=mic
            route(i.getStringExtra("route")?:"auto")
        }catch(e:Exception){ RoomPlugin.current.get()?.action("restricted");stopSelf() }
        return START_NOT_STICKY
    }
    @Suppress("DEPRECATION")
    override fun onDestroy(){
        if(started){
            if(Build.VERSION.SDK_INT>=31)audio.clearCommunicationDevice() else audio.isSpeakerphoneOn=false
            if(Build.VERSION.SDK_INT>=26)request?.let{audio.abandonAudioFocusRequest(it)}
            else audio.abandonAudioFocus(focus)
            audio.mode=oldMode
        }
        started=false; hasMic=false
        super.onDestroy()
    }
}
