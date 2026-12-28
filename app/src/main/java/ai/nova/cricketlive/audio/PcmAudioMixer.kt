package ai.nova.cricketlive.audio

/**
 * Mixes 16-bit signed PCM microphone audio with synthesized TTS commentary audio
 * using saturating addition to prevent clipping on outgoing broadcast streams.
 */
object PcmAudioMixer {

    fun mix16BitPcm(mic: ShortArray, tts: ShortArray, ttsGain: Float = 0.85f, micGain: Float = 1.0f): ShortArray {
        val len = minOf(mic.size, tts.size)
        val out = ShortArray(mic.size)
        for (i in mic.indices) {
            val m = mic[i] * micGain
            val t = if (i < len) tts[i] * ttsGain else 0f
            val sum = (m + t).toInt()
            out[i] = sum.coerceIn(Short.MIN_VALUE.toInt(), Short.MAX_VALUE.toInt()).toShort()
        }
        return out
    }
}
