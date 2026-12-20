package tv.jarvis

import android.Manifest
import android.app.Activity
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.media.projection.MediaProjectionManager
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.content.ContextCompat
import androidx.lifecycle.lifecycleScope
import kotlinx.coroutines.launch
import tv.jarvis.capture.CaptureEventBus
import tv.jarvis.capture.FrameCaptureResult
import tv.jarvis.capture.ScreenCaptureService
import tv.jarvis.overlay.JarvisMaskHero
import tv.jarvis.overlay.OrbOverlayView
import tv.jarvis.voice.OrbPhase
import tv.jarvis.voice.VoiceOrbController

class MainActivity : ComponentActivity() {

    private lateinit var controller: VoiceOrbController
    private var overlayVisible by mutableStateOf(false)

    private val audioPermissionLauncher = registerForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) { granted ->
        if (granted) {
            requestScreenCapture()
        } else {
            overlayVisible = true
            controller.onFrameReady(FrameCaptureResult.ProtectedScreen)
        }
    }

    private val projectionLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) { result ->
        if (result.resultCode == Activity.RESULT_OK && result.data != null) {
            val svcIntent = Intent(this, ScreenCaptureService::class.java).apply {
                putExtra(ScreenCaptureService.EXTRA_RESULT_CODE, result.resultCode)
                putExtra(ScreenCaptureService.EXTRA_DATA, result.data)
            }
            ContextCompat.startForegroundService(this, svcIntent)
        } else {
            controller.onFrameReady(FrameCaptureResult.ProtectedScreen)
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        val baseUrl = BuildConfig.BACKEND_BASE_URL.trimEnd('/')
        controller = VoiceOrbController(
            context = applicationContext,
            apiEndpoint = "$baseUrl/api/ask",
            voiceEndpoint = "$baseUrl/api/voice"
        )

        lifecycleScope.launch {
            CaptureEventBus.events.collect { frameResult ->
                overlayVisible = true
                controller.onFrameReady(frameResult)
            }
        }

        setContent {
            val uiState by controller.uiState.collectAsState()

            Box(
                modifier = Modifier
                    .fillMaxSize()
                    .background(Color(0xFF06060A)),
                contentAlignment = Alignment.Center
            ) {
                Column(
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.spacedBy(24.dp),
                    modifier = Modifier.padding(32.dp)
                ) {
                    JarvisMaskHero(
                        phase = if (overlayVisible) uiState.phase else OrbPhase.IDLE,
                        audioLevel = uiState.audioLevel,
                        sizeDp = 196
                    )

                    Text(
                        text = "Jarvis",
                        color = Color.White,
                        fontSize = 36.sp,
                        fontWeight = FontWeight.SemiBold
                    )

                    Text(
                        text = "Voice and visual assistant for Android TV",
                        color = Color.White.copy(alpha = 0.62f),
                        fontSize = 16.sp
                    )

                    Button(
                        onClick = { launchJarvis() },
                        shape = RoundedCornerShape(999.dp),
                        colors = ButtonDefaults.buttonColors(containerColor = Color.White),
                        modifier = Modifier.padding(top = 8.dp)
                    ) {
                        Text(
                            text = "Ask Jarvis",
                            color = Color(0xFF0A0B0F),
                            fontSize = 16.sp,
                            fontWeight = FontWeight.SemiBold,
                            modifier = Modifier.padding(horizontal = 20.dp, vertical = 6.dp)
                        )
                    }
                }

                if (overlayVisible) {
                    OrbOverlayView(
                        state = uiState,
                        onAskAgain = { launchJarvis() },
                        onStopSpeaking = { controller.stopSpeaking() },
                        onDismiss = {
                            controller.dismiss()
                            overlayVisible = false
                        }
                    )
                }
            }
        }
    }

    private fun launchJarvis() {
        val granted = ContextCompat.checkSelfPermission(
            this,
            Manifest.permission.RECORD_AUDIO
        ) == PackageManager.PERMISSION_GRANTED

        if (granted) {
            requestScreenCapture()
        } else {
            audioPermissionLauncher.launch(Manifest.permission.RECORD_AUDIO)
        }
    }

    private fun requestScreenCapture() {
        overlayVisible = true
        controller.setCapturing()
        val mgr = getSystemService(Context.MEDIA_PROJECTION_SERVICE) as MediaProjectionManager
        projectionLauncher.launch(mgr.createScreenCaptureIntent())
    }

    override fun onDestroy() {
        controller.release()
        super.onDestroy()
    }
}
