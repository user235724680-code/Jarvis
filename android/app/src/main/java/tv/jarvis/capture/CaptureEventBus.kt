package tv.jarvis.capture

import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.asSharedFlow

object CaptureEventBus {
    private val _events = MutableSharedFlow<FrameCaptureResult>(extraBufferCapacity = 1)
    val events = _events.asSharedFlow()

    fun emit(result: FrameCaptureResult) {
        _events.tryEmit(result)
    }
}
