import type { AndroidFile } from "../types";

export const ANDROID_CODE_KIT: AndroidFile[] = [
  {
    id: "manifest",
    filename: "AndroidManifest.xml",
    path: "app/src/main/AndroidManifest.xml",
    language: "xml",
    summary: "MediaProjection foreground service, microphone, overlay window, and Android TV Leanback declarations.",
    content: `<manifest xmlns:android="http://schemas.android.com/apk/res/android">

    <uses-permission android:name="android.permission.INTERNET" />
    <uses-permission android:name="android.permission.RECORD_AUDIO" />
    <uses-permission android:name="android.permission.SYSTEM_ALERT_WINDOW" />
    <uses-permission android:name="android.permission.FOREGROUND_SERVICE" />
    <uses-permission android:name="android.permission.FOREGROUND_SERVICE_MEDIA_PROJECTION" />

    <uses-feature android:name="android.software.leanback" android:required="true" />
    <uses-feature android:name="android.hardware.touchscreen" android:required="false" />
    <uses-feature android:name="android.hardware.microphone" android:required="true" />

    <application
        android:name=".JarvisApp"
        android:label="Jarvis"
        android:theme="@style/Theme.Jarvis"
        android:supportsRtl="true">

        <activity
            android:name=".MainActivity"
            android:exported="true"
            android:launchMode="singleTask"
            android:configChanges="keyboard|keyboardHidden|navigation">
            <intent-filter>
                <action android:name="android.intent.action.MAIN" />
                <category android:name="android.intent.category.LEANBACK_LAUNCHER" />
            </intent-filter>
        </activity>

        <!-- Foreground service required on Android 10+ for MediaProjection -->
        <service
            android:name=".capture.ScreenCaptureService"
            android:exported="false"
            android:foregroundServiceType="mediaProjection" />

        <!-- Floating overlay service hosting the glowing orb -->
        <service
            android:name=".overlay.OrbOverlayService"
            android:exported="false" />
    </application>
</manifest>`,
  },
  {
    id: "capture-service",
    filename: "ScreenCaptureService.kt",
    path: "app/src/main/java/tv/jarvis/capture/ScreenCaptureService.kt",
    language: "kotlin",
    summary: "Captures a single frame via MediaProjection, detects black/empty DRM frames, and compresses to JPEG.",
    content: `package tv.jarvis.capture

import android.app.*
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Color
import android.graphics.PixelFormat
import android.hardware.display.DisplayManager
import android.hardware.display.VirtualDisplay
import android.media.ImageReader
import android.media.projection.MediaProjection
import android.media.projection.MediaProjectionManager
import android.os.*
import androidx.core.app.NotificationCompat
import java.io.ByteArrayOutputStream
import kotlin.math.max

sealed class FrameCaptureResult {
    data class Captured(val jpegBytes: ByteArray, val width: Int, val height: Int) : FrameCaptureResult()
    data object ProtectedScreen : FrameCaptureResult()
}

class ScreenCaptureService : Service() {

    private var mediaProjection: MediaProjection? = null
    private var virtualDisplay: VirtualDisplay? = null
    private var imageReader: ImageReader? = null

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        startForeground(NOTIFICATION_ID, buildNotification())
        val resultCode = intent?.getIntExtra(EXTRA_RESULT_CODE, Activity.RESULT_CANCELED) ?: Activity.RESULT_CANCELED
        val data = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            intent?.getParcelableExtra(EXTRA_DATA, Intent::class.java)
        } else {
            @Suppress("DEPRECATION")
            intent?.getParcelableExtra(EXTRA_DATA)
        }

        if (data != null) {
            val mgr = getSystemService(Context.MEDIA_PROJECTION_SERVICE) as MediaProjectionManager
            mediaProjection = mgr.getMediaProjection(resultCode, data)
            captureSingleFrame { result ->
                CaptureEventBus.emit(result)
                stopSelf()
            }
        } else {
            CaptureEventBus.emit(FrameCaptureResult.ProtectedScreen)
            stopSelf()
        }
        return START_NOT_STICKY
    }

    private fun captureSingleFrame(onResult: (FrameCaptureResult) -> Unit) {
        val metrics = resources.displayMetrics
        val captureW = 1024
        val captureH = (metrics.heightPixels * (captureW.toFloat() / metrics.widthPixels)).toInt().coerceAtLeast(576)

        imageReader = ImageReader.newInstance(captureW, captureH, PixelFormat.RGBA_8888, 2)
        val handler = Handler(Looper.getMainLooper())
        var handled = false

        imageReader?.setOnImageAvailableListener({ reader ->
            if (handled) return@setOnImageAvailableListener
            val image = reader.acquireLatestImage() ?: return@setOnImageAvailableListener
            handled = true

            try {
                val plane = image.planes[0]
                val buffer = plane.buffer
                val pixelStride = plane.pixelStride
                val rowStride = plane.rowStride
                val rowPadding = rowStride - pixelStride * captureW

                val rawBitmap = Bitmap.createBitmap(
                    captureW + rowPadding / pixelStride,
                    captureH,
                    Bitmap.Config.ARGB_8888
                )
                rawBitmap.copyPixelsFromBuffer(buffer)
                val cropped = Bitmap.createBitmap(rawBitmap, 0, 0, captureW, captureH)

                if (isProtectedBlackFrame(cropped)) {
                    onResult(FrameCaptureResult.ProtectedScreen)
                } else {
                    val out = ByteArrayOutputStream()
                    cropped.compress(Bitmap.CompressFormat.JPEG, 78, out)
                    onResult(FrameCaptureResult.Captured(out.toByteArray(), captureW, captureH))
                }
                cropped.recycle()
                rawBitmap.recycle()
            } catch (_: Throwable) {
                onResult(FrameCaptureResult.ProtectedScreen)
            } finally {
                image.close()
                releaseProjection()
            }
        }, handler)

        virtualDisplay = mediaProjection?.createVirtualDisplay(
            "JarvisSingleFrame",
            captureW,
            captureH,
            metrics.densityDpi,
            DisplayManager.VIRTUAL_DISPLAY_FLAG_AUTO_MIRROR,
            imageReader?.surface,
            null,
            handler
        )

        // Safety timeout if DRM prevents frame emission altogether
        handler.postDelayed({
            if (!handled) {
                handled = true
                releaseProjection()
                onResult(FrameCaptureResult.ProtectedScreen)
            }
        }, 1800)
    }

    private fun isProtectedBlackFrame(bitmap: Bitmap): Boolean {
        val stepX = max(1, bitmap.width / 30)
        val stepY = max(1, bitmap.height / 30)
        var sum = 0.0
        var sumSq = 0.0
        var count = 0

        for (y in 0 until bitmap.height step stepY) {
            for (x in 0 until bitmap.width step stepX) {
                val p = bitmap.getPixel(x, y)
                val lum = 0.2126 * Color.red(p) + 0.7152 * Color.green(p) + 0.0722 * Color.blue(p)
                sum += lum
                sumSq += lum * lum
                count++
            }
        }
        if (count == 0) return true
        val mean = sum / count
        val variance = (sumSq / count) - (mean * mean)
        return mean < 4.5 && variance < 10.0
    }

    private fun releaseProjection() {
        virtualDisplay?.release()
        virtualDisplay = null
        imageReader?.close()
        imageReader = null
        mediaProjection?.stop()
        mediaProjection = null
    }

    private fun buildNotification(): Notification {
        val channelId = "jarvis_capture"
        val nm = getSystemService(NOTIFICATION_SERVICE) as NotificationManager
        nm.createNotificationChannel(
            NotificationChannel(channelId, "Screen Frame Capture", NotificationManager.IMPORTANCE_LOW)
        )
        return NotificationCompat.Builder(this, channelId)
            .setContentTitle("Jarvis")
            .setContentText("Capturing current screen frame")
            .setSmallIcon(android.R.drawable.ic_menu_camera)
            .build()
    }

    companion object {
        const val NOTIFICATION_ID = 1042
        const val EXTRA_RESULT_CODE = "result_code"
        const val EXTRA_DATA = "projection_data"
    }
}`,
  },
  {
    id: "voice-controller",
    filename: "VoiceOrbController.kt",
    path: "app/src/main/java/tv/jarvis/voice/VoiceOrbController.kt",
    language: "kotlin",
    summary: "Coordinates live SpeechRecognizer partial text, multimodal Gemini reply, and calm male voice playback via MediaPlayer.",
    content: `package tv.jarvis.voice

import android.content.Context
import android.content.Intent
import android.media.AudioAttributes
import android.media.MediaPlayer
import android.os.Bundle
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import android.util.Base64
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject
import tv.jarvis.capture.FrameCaptureResult
import java.io.File

enum class OrbPhase { IDLE, CAPTURING, LISTENING, THINKING, SPEAKING, ERROR }

data class OrbUiState(
    val phase: OrbPhase = OrbPhase.IDLE,
    val displayText: String = "",
    val isProtectedScreen: Boolean = false,
    val audioLevel: Float = 0f,
    val showingReply: Boolean = false
)

class VoiceOrbController(
    private val context: Context,
    private val apiEndpoint: String,   // e.g. https://your-host/api/ask
    private val voiceEndpoint: String  // e.g. https://your-host/api/voice
) {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
    private val http = OkHttpClient()
    private var recognizer: SpeechRecognizer? = null
    private var mediaPlayer: MediaPlayer? = null
    private var tempAudioFile: File? = null
    private var capturedFrame: FrameCaptureResult = FrameCaptureResult.ProtectedScreen

    private val _uiState = MutableStateFlow(OrbUiState())
    val uiState = _uiState.asStateFlow()

    fun onFrameReady(result: FrameCaptureResult) {
        capturedFrame = result
        val isProtected = result is FrameCaptureResult.ProtectedScreen
        _uiState.value = OrbUiState(
            phase = OrbPhase.LISTENING,
            isProtectedScreen = isProtected,
            displayText = "",
            showingReply = false
        )
        startListening()
    }

    private fun startListening() {
        recognizer?.destroy()
        recognizer = SpeechRecognizer.createSpeechRecognizer(context).apply {
            setRecognitionListener(object : RecognitionListener {
                override fun onRmsChanged(rmsdB: Float) {
                    val norm = ((rmsdB + 2f) / 12f).coerceIn(0f, 1f)
                    _uiState.value = _uiState.value.copy(audioLevel = norm)
                }

                override fun onPartialResults(results: Bundle?) {
                    val text = results?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull()
                    if (!text.isNullOrBlank()) {
                        _uiState.value = _uiState.value.copy(displayText = text, showingReply = false)
                    }
                }

                override fun onResults(results: Bundle?) {
                    val finalText = results?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull().orEmpty()
                    if (finalText.isBlank()) {
                        dismiss()
                        return
                    }
                    _uiState.value = _uiState.value.copy(
                        phase = OrbPhase.THINKING,
                        displayText = finalText,
                        audioLevel = 0f
                    )
                    sendToGemini(finalText)
                }

                override fun onError(error: Int) {
                    _uiState.value = _uiState.value.copy(
                        phase = OrbPhase.ERROR,
                        displayText = "Didn't catch that. Press the orb to try again."
                    )
                }

                override fun onReadyForSpeech(params: Bundle?) {}
                override fun onBeginningOfSpeech() {}
                override fun onBufferReceived(buffer: ByteArray?) {}
                override fun onEndOfSpeech() {
                    _uiState.value = _uiState.value.copy(phase = OrbPhase.THINKING)
                }
                override fun onEvent(eventType: Int, params: Bundle?) {}
            })
        }

        val intent = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
            putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
            putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)
            putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_COMPLETE_SILENCE_LENGTH_MILLIS, 1400L)
        }
        recognizer?.startListening(intent)
    }

    private fun sendToGemini(transcript: String) {
        scope.launch {
            try {
                val reply = withContext(Dispatchers.IO) {
                    val json = JSONObject().apply {
                        put("transcript", transcript)
                        when (val frame = capturedFrame) {
                            is FrameCaptureResult.Captured -> {
                                put("isProtectedScreen", false)
                                put("mimeType", "image/jpeg")
                                put("imageBase64", Base64.encodeToString(frame.jpegBytes, Base64.NO_WRAP))
                            }
                            FrameCaptureResult.ProtectedScreen -> {
                                put("isProtectedScreen", true)
                            }
                        }
                    }

                    val req = Request.Builder()
                        .url(apiEndpoint)
                        .post(json.toString().toRequestBody("application/json".toMediaType()))
                        .build()

                    http.newCall(req).execute().use { resp ->
                        val body = resp.body?.string().orEmpty()
                        if (!resp.isSuccessful) {
                            error("Request failed (\${resp.code})")
                        }
                        JSONObject(body).optString("reply")
                    }
                }

                // Smooth crossfade inside Compose glass box triggered by showingReply = true
                _uiState.value = _uiState.value.copy(
                    phase = OrbPhase.SPEAKING,
                    displayText = reply,
                    showingReply = true
                )
                playMaleVoice(reply)
            } catch (err: Throwable) {
                _uiState.value = _uiState.value.copy(
                    phase = OrbPhase.ERROR,
                    displayText = err.message ?: "Unable to reach Jarvis."
                )
            }
        }
    }

    private fun playMaleVoice(text: String) {
        stopSpeaking()
        scope.launch {
            try {
                val wavBytes = withContext(Dispatchers.IO) {
                    val json = JSONObject().apply { put("text", text) }
                    val req = Request.Builder()
                        .url(voiceEndpoint)
                        .post(json.toString().toRequestBody("application/json".toMediaType()))
                        .build()

                    http.newCall(req).execute().use { resp ->
                        val body = resp.body?.string().orEmpty()
                        if (!resp.isSuccessful) {
                            error("Voice request failed (\${resp.code})")
                        }
                        val audioBase64 = JSONObject(body).optString("audioBase64")
                        if (audioBase64.isBlank()) error("Empty voice audio")
                        Base64.decode(audioBase64, Base64.DEFAULT)
                    }
                }

                val file = File(context.cacheDir, "jarvis_voice_\${System.currentTimeMillis()}.wav")
                file.writeBytes(wavBytes)
                tempAudioFile = file

                mediaPlayer = MediaPlayer().apply {
                    setAudioAttributes(
                        AudioAttributes.Builder()
                            .setUsage(AudioAttributes.USAGE_ASSISTANT)
                            .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                            .build()
                    )
                    setDataSource(file.absolutePath)
                    setOnPreparedListener { mp ->
                        _uiState.value = _uiState.value.copy(phase = OrbPhase.SPEAKING)
                        mp.start()
                    }
                    setOnCompletionListener {
                        stopSpeaking()
                    }
                    setOnErrorListener { _, _, _ ->
                        stopSpeaking()
                        true
                    }
                    prepareAsync()
                }
            } catch (_: Throwable) {
                _uiState.value = _uiState.value.copy(phase = OrbPhase.IDLE, audioLevel = 0f)
            }
        }
    }

    fun stopSpeaking() {
        mediaPlayer?.let {
            runCatching { if (it.isPlaying) it.stop() }
            it.release()
        }
        mediaPlayer = null
        tempAudioFile?.delete()
        tempAudioFile = null
        _uiState.value = _uiState.value.copy(phase = OrbPhase.IDLE, audioLevel = 0f)
    }

    fun dismiss() {
        recognizer?.stopListening()
        recognizer?.destroy()
        stopSpeaking()
        _uiState.value = OrbUiState()
    }

    fun release() {
        dismiss()
        scope.cancel()
    }
}`,
  },
  {
    id: "compose-ui",
    filename: "OrbOverlayView.kt",
    path: "app/src/main/java/tv/jarvis/overlay/OrbOverlayView.kt",
    language: "kotlin",
    summary: "Apple-like frosted glass Compose overlay with glowing plasma orb, DRM status note, AnimatedContent crossfade, and remote Stop/Dismiss controls.",
    content: `package tv.jarvis.overlay

import androidx.compose.animation.*
import androidx.compose.animation.core.*
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.blur
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import tv.jarvis.voice.OrbPhase
import tv.jarvis.voice.OrbUiState

@Composable
fun OrbOverlayView(
    state: OrbUiState,
    onStopSpeaking: () -> Unit,
    onDismiss: () -> Unit
) {
    val infinite = rememberInfiniteTransition(label = "orb")
    val pulse by infinite.animateFloat(
        initialValue = 0.94f,
        targetValue = 1.08f,
        animationSpec = infiniteRepeatable(
            animation = tween(2600, easing = FastOutSlowInEasing),
            repeatMode = RepeatMode.Reverse
        ),
        label = "pulse"
    )

    Box(
        modifier = Modifier
            .fillMaxSize()
            .padding(horizontal = 48.dp, vertical = 40.dp),
        contentAlignment = Alignment.BottomCenter
    ) {
        Column(
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(20.dp)
        ) {
            // Frosted Apple-like glass panel with crossfading transcript -> Gemini reply
            Column(
                modifier = Modifier
                    .widthIn(min = 380.dp, max = 760.dp)
                    .clip(RoundedCornerShape(28.dp))
                    .background(Color(0xA610121A))
                    .border(1.dp, Color.White.copy(alpha = 0.16f), RoundedCornerShape(28.dp))
                    .padding(horizontal = 28.dp, vertical = 22.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp)
            ) {
                if (state.isProtectedScreen) {
                    Text(
                        text = "Protected screen — answering from voice",
                        color = Color.White.copy(alpha = 0.68f),
                        fontSize = 13.sp,
                        fontWeight = FontWeight.Medium
                    )
                }

                AnimatedContent(
                    targetState = Pair(state.showingReply, state.displayText),
                    transitionSpec = {
                        (fadeIn(tween(380)) + slideInVertically { it / 6 }) togetherWith
                            fadeOut(tween(240))
                    },
                    label = "glassTextCrossfade"
                ) { (_, text) ->
                    Text(
                        text = text.ifEmpty { "Listening..." },
                        color = Color.White,
                        fontSize = 22.sp,
                        lineHeight = 30.sp,
                        fontWeight = if (state.showingReply) FontWeight.Normal else FontWeight.Medium
                    )
                }

                Row(
                    horizontalArrangement = Arrangement.spacedBy(12.dp),
                    modifier = Modifier.padding(top = 6.dp)
                ) {
                    if (state.phase == OrbPhase.SPEAKING) {
                        Button(
                            onClick = onStopSpeaking,
                            colors = ButtonDefaults.buttonColors(containerColor = Color.White.copy(alpha = 0.14f))
                        ) { Text("Stop", color = Color.White) }
                    }
                    Button(
                        onClick = onDismiss,
                        colors = ButtonDefaults.buttonColors(containerColor = Color.White.copy(alpha = 0.10f))
                    ) { Text("Dismiss", color = Color.White) }
                }
            }

            // Luminous Apple-inspired plasma orb
            Box(
                modifier = Modifier.size(84.dp),
                contentAlignment = Alignment.Center
            ) {
                Canvas(
                    modifier = Modifier
                        .size(72.dp * (if (state.phase == OrbPhase.SPEAKING) pulse else 1f + state.audioLevel * 0.22f))
                        .blur(12.dp)
                ) {
                    drawCircle(
                        brush = Brush.radialGradient(
                            colors = listOf(Color(0xFF7DD3FC), Color(0xFF818CF8), Color(0xFFF9A8D4), Color.Transparent),
                            center = Offset(size.width * 0.45f, size.height * 0.4f),
                            radius = size.minDimension * 0.65f
                        )
                    )
                }
                Box(
                    modifier = Modifier
                        .size(56.dp)
                        .clip(RoundedCornerShape(28.dp))
                        .border(1.dp, Color.White.copy(alpha = 0.5f), RoundedCornerShape(28.dp))
                        .background(
                            Brush.linearGradient(
                                listOf(Color(0xCC38BDF8), Color(0xCC6366F1), Color(0xCCF472B6))
                            )
                        )
                )
            }
        }
    }
}`,
  },
  {
    id: "gradle",
    filename: "build.gradle.kts",
    path: "app/build.gradle.kts",
    language: "gradle",
    summary: "Module Gradle dependencies for Android TV Compose, coroutines, and OkHttp.",
    content: `plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
    id("org.jetbrains.kotlin.plugin.compose")
}

android {
    namespace = "tv.jarvis"
    compileSdk = 35

    defaultConfig {
        applicationId = "tv.jarvis"
        minSdk = 28
        targetSdk = 35
        versionCode = 1
        versionName = "1.0"
    }

    buildFeatures {
        compose = true
    }
}

dependencies {
    implementation("androidx.core:core-ktx:1.15.0")
    implementation("androidx.activity:activity-compose:1.9.3")
    implementation(platform("androidx.compose:compose-bom:2024.11.00"))
    implementation("androidx.compose.ui:ui")
    implementation("androidx.compose.material3:material3")
    implementation("androidx.tv:tv-foundation:1.0.0-alpha11")
    implementation("androidx.tv:tv-material:1.0.0")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.9.0")
    implementation("com.squareup.okhttp3:okhttp:4.12.0")
}`,
  },
];
