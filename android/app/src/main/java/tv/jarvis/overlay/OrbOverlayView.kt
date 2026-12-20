package tv.jarvis.overlay

import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.blur
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import tv.jarvis.R
import tv.jarvis.voice.OrbPhase
import tv.jarvis.voice.OrbUiState

@Composable
fun JarvisMaskHero(
    phase: OrbPhase,
    audioLevel: Float,
    sizeDp: Int = 180
) {
    val isSpeaking = phase == OrbPhase.SPEAKING
    val isListening = phase == OrbPhase.LISTENING
    val isThinking = phase == OrbPhase.THINKING
    val lvl = audioLevel.coerceIn(0f, 1f)

    val infinite = rememberInfiniteTransition(label = "jarvisMaskGlow")
    val glowPulse by infinite.animateFloat(
        initialValue = 0.72f,
        targetValue = 1.0f,
        animationSpec = infiniteRepeatable(
            animation = tween(1200, easing = FastOutSlowInEasing),
            repeatMode = RepeatMode.Reverse
        ),
        label = "glowPulse"
    )

    val eyeAlpha = when {
        isSpeaking -> (0.72f + lvl * 0.28f) * glowPulse
        isListening -> 0.56f + lvl * 0.34f
        isThinking -> 0.70f * glowPulse
        phase == OrbPhase.CAPTURING -> 1f
        phase == OrbPhase.ERROR -> 0.62f
        else -> 0.24f
    }.coerceIn(0f, 1f)

    val seamAlpha = when {
        isSpeaking -> (0.62f + lvl * 0.38f) * glowPulse
        isListening -> 0.32f + lvl * 0.25f
        isThinking -> 0.50f * glowPulse
        else -> 0.08f
    }.coerceIn(0f, 1f)

    val mouthAlpha = if (isSpeaking) ((0.55f + lvl * 0.45f) * glowPulse).coerceIn(0f, 1f) else 0f

    val haloColor = when (phase) {
        OrbPhase.ERROR -> Color(0xFFFBBF24)
        OrbPhase.THINKING -> Color(0xFF818CF8)
        else -> Color(0xFF38BDF8)
    }

    Box(
        modifier = Modifier.size((sizeDp * 1.4).dp),
        contentAlignment = Alignment.Center
    ) {
        // Luminous atmospheric backlight behind the mask
        Canvas(
            modifier = Modifier
                .size((sizeDp * 1.38).dp)
                .blur(if (isSpeaking) 28.dp else 22.dp)
        ) {
            drawCircle(
                brush = Brush.radialGradient(
                    colors = listOf(
                        haloColor.copy(alpha = if (isSpeaking) 0.56f * glowPulse else if (isListening || isThinking) 0.34f else 0.16f),
                        Color(0xFFF5C669).copy(alpha = if (isSpeaking) 0.18f else 0.08f),
                        Color.Transparent
                    ),
                    center = Offset(size.width / 2f, size.height / 2f),
                    radius = size.minDimension * 0.56f
                )
            )
        }

        // Photorealistic open robotic mask
        Box(
            modifier = Modifier
                .size(sizeDp.dp)
                .clip(RoundedCornerShape(percent = 50))
        ) {
            Image(
                painter = painterResource(id = R.drawable.jarvis_mask_open),
                contentDescription = "Jarvis mask",
                contentScale = ContentScale.Fit,
                modifier = Modifier.fillMaxSize()
            )

            // Left eye slit glowing light
            Box(
                modifier = Modifier
                    .align(Alignment.Center)
                    .offset(x = (-(sizeDp * 0.145f)).dp, y = (-(sizeDp * 0.025f)).dp)
                    .rotate(9f)
                    .size(width = (sizeDp * 0.155f).dp, height = (sizeDp * 0.055f).dp)
                    .alpha(eyeAlpha)
                    .blur(6.dp)
                    .background(
                        Brush.radialGradient(
                            listOf(Color.White, haloColor, Color.Transparent)
                        )
                    )
            )

            // Right eye slit glowing light
            Box(
                modifier = Modifier
                    .align(Alignment.Center)
                    .offset(x = (sizeDp * 0.145f).dp, y = (-(sizeDp * 0.025f)).dp)
                    .rotate(-9f)
                    .size(width = (sizeDp * 0.155f).dp, height = (sizeDp * 0.055f).dp)
                    .alpha(eyeAlpha)
                    .blur(6.dp)
                    .background(
                        Brush.radialGradient(
                            listOf(Color.White, haloColor, Color.Transparent)
                        )
                    )
            )

            // Forehead V-chevron seam glowing light
            Box(
                modifier = Modifier
                    .align(Alignment.Center)
                    .offset(y = (-(sizeDp * 0.21f)).dp)
                    .size(width = (sizeDp * 0.28f).dp, height = (sizeDp * 0.16f).dp)
                    .alpha(seamAlpha)
                    .blur(10.dp)
                    .background(
                        Brush.radialGradient(
                            listOf(haloColor, Color.Transparent)
                        )
                    )
            )

            // Subtle glowing mouth seam light when speaking
            if (mouthAlpha > 0f) {
                Box(
                    modifier = Modifier
                        .align(Alignment.Center)
                        .offset(y = (sizeDp * 0.255f).dp)
                        .size(width = (sizeDp * 0.24f).dp, height = (sizeDp * 0.026f).dp)
                        .alpha(mouthAlpha)
                        .blur(4.dp)
                        .background(
                            Brush.radialGradient(
                                listOf(Color.White, haloColor, Color.Transparent)
                            )
                        )
                )
            }
        }
    }
}

@Composable
fun OrbOverlayView(
    state: OrbUiState,
    onAskAgain: () -> Unit,
    onStopSpeaking: () -> Unit,
    onDismiss: () -> Unit
) {
    val statusLabel = when (state.phase) {
        OrbPhase.CAPTURING -> "Capturing frame"
        OrbPhase.LISTENING -> "Listening"
        OrbPhase.THINKING -> "Thinking"
        OrbPhase.SPEAKING -> "Speaking"
        OrbPhase.ERROR -> "Ready to retry"
        OrbPhase.IDLE -> "Jarvis"
    }

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(Color(0xB806060A))
            .padding(horizontal = 48.dp, vertical = 32.dp),
        contentAlignment = Alignment.BottomCenter
    ) {
        Column(
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(18.dp)
        ) {
            Column(
                modifier = Modifier
                    .widthIn(min = 420.dp, max = 760.dp)
                    .clip(RoundedCornerShape(28.dp))
                    .background(Color(0xC2121520))
                    .border(1.dp, Color.White.copy(alpha = 0.16f), RoundedCornerShape(28.dp))
                    .padding(horizontal = 28.dp, vertical = 22.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp)
            ) {
                Row(
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Text(
                        text = statusLabel,
                        color = Color.White.copy(alpha = 0.85f),
                        fontSize = 13.sp,
                        fontWeight = FontWeight.Medium
                    )
                    if (state.isProtectedScreen) {
                        Text(
                            text = "· Protected screen — answering from voice",
                            color = Color(0xFFFDE68A),
                            fontSize = 13.sp,
                            fontWeight = FontWeight.Medium
                        )
                    }
                }

                AnimatedContent(
                    targetState = Pair(state.showingReply, state.displayText),
                    transitionSpec = {
                        (fadeIn(tween(380)) + slideInVertically { it / 6 }) togetherWith
                            fadeOut(tween(220))
                    },
                    label = "glassTextCrossfade"
                ) { (_, text) ->
                    Text(
                        text = text.ifEmpty { "Speak your question..." },
                        color = Color.White,
                        fontSize = 22.sp,
                        lineHeight = 31.sp,
                        fontWeight = if (state.showingReply) FontWeight.Normal else FontWeight.Medium
                    )
                }

                Row(
                    horizontalArrangement = Arrangement.spacedBy(12.dp),
                    modifier = Modifier.padding(top = 4.dp)
                ) {
                    if (state.phase == OrbPhase.SPEAKING) {
                        Button(
                            onClick = onStopSpeaking,
                            colors = ButtonDefaults.buttonColors(containerColor = Color.White.copy(alpha = 0.16f))
                        ) { Text("Stop speaking", color = Color.White) }
                    } else {
                        Button(
                            onClick = onAskAgain,
                            colors = ButtonDefaults.buttonColors(containerColor = Color.White)
                        ) { Text("Ask again", color = Color(0xFF0A0B0F), fontWeight = FontWeight.SemiBold) }
                    }

                    Button(
                        onClick = onDismiss,
                        colors = ButtonDefaults.buttonColors(containerColor = Color.White.copy(alpha = 0.10f))
                    ) { Text("Dismiss", color = Color.White) }
                }
            }

            JarvisMaskHero(
                phase = state.phase,
                audioLevel = state.audioLevel,
                sizeDp = 160
            )
        }
    }
}
