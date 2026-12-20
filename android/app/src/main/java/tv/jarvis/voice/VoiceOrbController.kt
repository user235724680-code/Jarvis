package tv.jarvis.voice

import android.content.Context
import android.content.Intent
import android.media.AudioAttributes
import android.media.MediaPlayer
import android.os.Bundle
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import android.util.Base64
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject
import tv.jarvis.capture.FrameCaptureResult
import java.io.File
import java.util.concurrent.TimeUnit
import kotlin.math.sin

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
    private val apiEndpoint: String,
    private val voiceEndpoint: String
) {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
    private val http = OkHttpClient.Builder()
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(45, TimeUnit.SECONDS)
        .writeTimeout(30, TimeUnit.SECONDS)
        .build()

    private var recognizer: SpeechRecognizer? = null
    private var mediaPlayer: MediaPlayer? = null
    private var pulseJob: Job? = null
    private var tempAudioFile: File? = null
    private var capturedFrame: FrameCaptureResult = FrameCaptureResult.ProtectedScreen

    private val _uiState = MutableStateFlow(OrbUiState())
    val uiState = _uiState.asStateFlow()

    fun setCapturing() {
        stopSpeaking()
        _uiState.value = OrbUiState(phase = OrbPhase.CAPTURING)
    }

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
        if (!SpeechRecognizer.isRecognitionAvailable(context)) {
            _uiState.value = _uiState.value.copy(
                phase = OrbPhase.ERROR,
                displayText = "Speech recognition isn't available on this TV."
            )
            return
        }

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
                        displayText = "Didn't catch that. Press Ask Jarvis to try again."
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
                            error("Request failed (${resp.code})")
                        }
                        JSONObject(body).optString("reply")
                    }
                }

                if (reply.isBlank()) {
                    _uiState.value = _uiState.value.copy(
                        phase = OrbPhase.ERROR,
                        displayText = "Jarvis returned an empty reply."
                    )
                    return@launch
                }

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

    private fun startSpeakingPulse() {
        pulseJob?.cancel()
        val start = System.currentTimeMillis()
        pulseJob = scope.launch {
            while (isActive) {
                val elapsed = (System.currentTimeMillis() - start) / 1000.0
                val wave = (0.35 + sin(elapsed * 4.6) * 0.25 + sin(elapsed * 7.8) * 0.14)
                    .toFloat()
                    .coerceIn(0.15f, 0.95f)
                _uiState.value = _uiState.value.copy(audioLevel = wave)
                delay(50)
            }
        }
    }

    private fun playMaleVoice(text: String) {
        stopSpeaking()
        _uiState.value = _uiState.value.copy(phase = OrbPhase.SPEAKING)
        startSpeakingPulse()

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
                            error("Voice request failed (${resp.code})")
                        }
                        val audioBase64 = JSONObject(body).optString("audioBase64")
                        if (audioBase64.isBlank()) error("Empty voice audio")
                        Base64.decode(audioBase64, Base64.DEFAULT)
                    }
                }

                val file = File(context.cacheDir, "jarvis_voice_${System.currentTimeMillis()}.wav")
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
                stopSpeaking()
            }
        }
    }

    fun stopSpeaking() {
        pulseJob?.cancel()
        pulseJob = null
        mediaPlayer?.let {
            runCatching { if (it.isPlaying) it.stop() }
            it.release()
        }
        mediaPlayer = null
        tempAudioFile?.delete()
        tempAudioFile = null
        if (_uiState.value.phase == OrbPhase.SPEAKING) {
            _uiState.value = _uiState.value.copy(phase = OrbPhase.IDLE, audioLevel = 0f)
        } else {
            _uiState.value = _uiState.value.copy(audioLevel = 0f)
        }
    }

    fun dismiss() {
        recognizer?.stopListening()
        recognizer?.destroy()
        recognizer = null
        stopSpeaking()
        _uiState.value = OrbUiState()
    }

    fun release() {
        dismiss()
        scope.cancel()
    }
}
