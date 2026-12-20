package tv.jarvis.overlay

import android.app.Service
import android.content.Intent
import android.os.IBinder

class OrbOverlayService : Service() {
    override fun onBind(intent: Intent?): IBinder? = null
}
