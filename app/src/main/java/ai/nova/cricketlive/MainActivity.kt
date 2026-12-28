package ai.nova.cricketlive

import android.Manifest
import android.content.pm.PackageManager
import android.graphics.Color
import android.os.Bundle
import android.view.Gravity
import android.view.SurfaceHolder
import android.view.ViewGroup
import android.widget.Button
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast
import androidx.appcompat.app.AppCompatActivity
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat
import com.pedro.common.ConnectChecker
import com.pedro.library.rtmp.RtmpCamera2
import com.pedro.library.view.OpenGlView

class MainActivity : AppCompatActivity(), ConnectChecker, SurfaceHolder.Callback {

    private lateinit var openGlView: OpenGlView
    private lateinit var rtmpCamera2: RtmpCamera2
    private lateinit var statusText: TextView
    private lateinit var urlInput: EditText
    private lateinit var keyInput: EditText
    private lateinit var btnStream: Button

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        val root = FrameLayout(this)
        root.setBackgroundColor(Color.parseColor("#090D16"))

        openGlView = OpenGlView(this)
        openGlView.holder.addCallback(this)
        root.addView(openGlView, FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.MATCH_PARENT
        ))

        val controls = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(24, 24, 24, 24)
            setBackgroundColor(Color.parseColor("#CC090D16"))
        }

        statusText = TextView(this).apply {
            text = "NOVA Live Studio • Ready for YouTube / Facebook RTMPS"
            setTextColor(Color.parseColor("#00E5FF"))
            textSize = 14f
        }
        controls.addView(statusText)

        urlInput = EditText(this).apply {
            hint = "RTMP/RTMPS URL"
            setText("rtmps://live-api-s.facebook.com:443/rtmp/")
            setTextColor(Color.WHITE)
            setHintTextColor(Color.GRAY)
        }
        controls.addView(urlInput)

        keyInput = EditText(this).apply {
            hint = "Paste Stream Key (never logged)"
            setTextColor(Color.WHITE)
            setHintTextColor(Color.GRAY)
        }
        controls.addView(keyInput)

        val btnRow = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }

        btnStream = Button(this).apply {
            text = "START LIVE"
            setOnClickListener { toggleStream() }
        }
        val btnSwitch = Button(this).apply {
            text = "SWITCH CAM"
            setOnClickListener {
                try {
                    rtmpCamera2.switchCamera()
                } catch (e: Exception) {
                    Toast.makeText(this@MainActivity, e.message, Toast.LENGTH_SHORT).show()
                }
            }
        }
        btnRow.addView(btnStream, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        btnRow.addView(btnSwitch, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        controls.addView(btnRow)

        val params = FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.WRAP_CONTENT,
            Gravity.BOTTOM
        )
        root.addView(controls, params)
        setContentView(root)

        rtmpCamera2 = RtmpCamera2(openGlView, this)
        requestPermissionsIfNeeded()
    }

    private fun requestPermissionsIfNeeded() {
        val needed = listOf(Manifest.permission.CAMERA, Manifest.permission.RECORD_AUDIO)
            .filter { ContextCompat.checkSelfPermission(this, it) != PackageManager.PERMISSION_GRANTED }
        if (needed.isNotEmpty()) {
            ActivityCompat.requestPermissions(this, needed.toTypedArray(), 100)
        }
    }

    private fun toggleStream() {
        if (!rtmpCamera2.isStreaming) {
            val baseUrl = urlInput.text.toString().trim().trimEnd('/')
            val key = keyInput.text.toString().trim()
            if (baseUrl.isEmpty() || key.isEmpty()) {
                Toast.makeText(this, "Enter Server URL and Stream Key", Toast.LENGTH_SHORT).show()
                return
            }
            if (rtmpCamera2.prepareAudio() && rtmpCamera2.prepareVideo(1280, 720, 30, 2500 * 1024, 0)) {
                rtmpCamera2.startStream("$baseUrl/$key")
                btnStream.text = "STOP LIVE"
                statusText.text = "Connecting..."
            } else {
                Toast.makeText(this, "Encoder init failed", Toast.LENGTH_SHORT).show()
            }
        } else {
            rtmpCamera2.stopStream()
            btnStream.text = "START LIVE"
            statusText.text = "Stream stopped"
        }
    }

    override fun surfaceCreated(holder: SurfaceHolder) {
        if (!rtmpCamera2.isOnPreview &&
            ContextCompat.checkSelfPermission(this, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED
        ) {
            rtmpCamera2.startPreview()
        }
    }

    override fun surfaceChanged(holder: SurfaceHolder, format: Int, width: Int, height: Int) {}

    override fun surfaceDestroyed(holder: SurfaceHolder) {
        if (rtmpCamera2.isStreaming) rtmpCamera2.stopStream()
        if (rtmpCamera2.isOnPreview) rtmpCamera2.stopPreview()
    }

    override fun onConnectionStarted(url: String) = runOnUiThread { statusText.text = "Connecting to server..." }
    override fun onConnectionSuccess() = runOnUiThread { statusText.text = "LIVE NOW!" }
    override fun onConnectionFailed(reason: String) = runOnUiThread {
        statusText.text = "Failed: $reason"
        rtmpCamera2.stopStream()
        btnStream.text = "START LIVE"
    }
    override fun onNewBitrate(bitrate: Long) {}
    override fun onDisconnect() = runOnUiThread { statusText.text = "Disconnected" }
    override fun onAuthError() = runOnUiThread { statusText.text = "Auth Error (check stream key)" }
    override fun onAuthSuccess() = runOnUiThread { statusText.text = "Authenticated" }
}
