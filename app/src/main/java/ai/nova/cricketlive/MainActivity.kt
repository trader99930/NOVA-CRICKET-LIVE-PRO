package ai.nova.cricketlive

import android.Manifest
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.SharedPreferences
import android.content.pm.ActivityInfo
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.RectF
import android.net.ConnectivityManager
import android.net.wifi.WifiManager
import android.os.BatteryManager
import android.os.Bundle
import android.speech.tts.TextToSpeech
import android.text.format.Formatter
import android.util.Base64
import android.view.SurfaceHolder
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.webkit.JavascriptInterface
import android.webkit.WebChromeClient
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import android.widget.Toast
import androidx.appcompat.app.AppCompatActivity
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.security.crypto.EncryptedSharedPreferences
import androidx.security.crypto.MasterKey
import com.pedro.common.ConnectChecker
import com.pedro.encoder.input.gl.render.filters.`object`.ImageObjectFilterRender
import com.pedro.encoder.utils.gl.TranslateTo
import com.pedro.library.rtmp.RtmpCamera2
import com.pedro.library.view.OpenGlView
import java.io.BufferedReader
import java.io.InputStreamReader
import java.net.HttpURLConnection
import java.net.ServerSocket
import java.net.Socket
import java.net.URL
import java.nio.charset.StandardCharsets
import java.util.Locale

@Suppress("DEPRECATION")
class MainActivity : AppCompatActivity(), ConnectChecker, SurfaceHolder.Callback, TextToSpeech.OnInitListener {

    private lateinit var openGlView: OpenGlView
    private lateinit var rtmpCamera2: RtmpCamera2
    private var scoreboardFilter: ImageObjectFilterRender? = null
    private lateinit var webView: WebView
    private lateinit var prefs: SharedPreferences
    private var tts: TextToSpeech? = null
    private var ttsReady = false
    private var pendingStartPreview = false
    private var pendingUseFront = false

    private var syncServerSocket: ServerSocket? = null
    @Volatile private var syncServerRunning = false
    @Volatile private var syncPin = ""
    @Volatile private var lastSyncedJson = ""

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        prefs = try {
            val masterKey = MasterKey.Builder(this)
                .setKeyScheme(MasterKey.KeyScheme.AES256_GCM)
                .build()
            EncryptedSharedPreferences.create(
                this,
                "nova_secure_prefs",
                masterKey,
                EncryptedSharedPreferences.PrefKeyEncryptionScheme.AES256_SIV,
                EncryptedSharedPreferences.PrefValueEncryptionScheme.AES256_GCM
            )
        } catch (_: Exception) {
            getSharedPreferences("nova_cricket_live_prefs", MODE_PRIVATE)
        }
        tts = TextToSpeech(this, this)

        val root = FrameLayout(this)
        root.setBackgroundColor(Color.parseColor("#090D16"))

        openGlView = OpenGlView(this)
        openGlView.visibility = View.GONE
        openGlView.holder.addCallback(this)
        root.addView(openGlView, FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.MATCH_PARENT
        ))

        webView = WebView(this).apply {
            setBackgroundColor(Color.parseColor("#090D16"))
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.databaseEnabled = true
            settings.allowFileAccess = true
            settings.mediaPlaybackRequiresUserGesture = false
            addJavascriptInterface(NovaBridge(), "NovaBridge")
            webViewClient = WebViewClient()
            webChromeClient = object : WebChromeClient() {
                override fun getDefaultVideoPoster(): Bitmap =
                    Bitmap.createBitmap(1, 1, Bitmap.Config.ARGB_8888)
            }
        }
        root.addView(webView, FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.MATCH_PARENT
        ))
        setContentView(root)

        ViewCompat.setOnApplyWindowInsetsListener(root) { v, insets ->
            val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars())
            v.setPadding(bars.left, bars.top, bars.right, bars.bottom)
            insets
        }

        rtmpCamera2 = RtmpCamera2(openGlView, this)
        requestPermissionsIfNeeded()
        webView.loadUrl("file:///android_asset/index.html")
    }

    private fun requestPermissionsIfNeeded() {
        val needed = listOf(Manifest.permission.CAMERA, Manifest.permission.RECORD_AUDIO)
            .filter { ContextCompat.checkSelfPermission(this, it) != PackageManager.PERMISSION_GRANTED }
        if (needed.isNotEmpty()) {
            ActivityCompat.requestPermissions(this, needed.toTypedArray(), 100)
        }
    }

    override fun onInit(status: Int) {
        if (status == TextToSpeech.SUCCESS) {
            val res = tts?.setLanguage(Locale("hi", "IN"))
            if (res == TextToSpeech.LANG_MISSING_DATA || res == TextToSpeech.LANG_NOT_SUPPORTED) {
                tts?.setLanguage(Locale.ENGLISH)
            }
            ttsReady = true
        }
    }

    override fun surfaceCreated(holder: SurfaceHolder) {
        if ((pendingStartPreview || openGlView.visibility == View.VISIBLE) && !rtmpCamera2.isOnPreview &&
            ContextCompat.checkSelfPermission(this, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED
        ) {
            pendingStartPreview = false
            try {
                rtmpCamera2.startPreview()
                if (pendingUseFront != rtmpCamera2.isFrontCamera) rtmpCamera2.switchCamera()
            } catch (e: Exception) {
                Toast.makeText(this, "Preview error: ${e.message}", Toast.LENGTH_SHORT).show()
            }
        }
        try {
            if (scoreboardFilter == null) {
                val filter = ImageObjectFilterRender()
                rtmpCamera2.glInterface.setFilter(filter)
                filter.setScale(94f, 16f)
                filter.setPosition(TranslateTo.BOTTOM)
                scoreboardFilter = filter
            }
        } catch (_: Exception) {}
    }

    override fun surfaceChanged(holder: SurfaceHolder, format: Int, width: Int, height: Int) {}
    override fun surfaceDestroyed(holder: SurfaceHolder) {
        if (rtmpCamera2.isStreaming) rtmpCamera2.stopStream()
        if (rtmpCamera2.isOnPreview) rtmpCamera2.stopPreview()
    }

    override fun onConnectionStarted(url: String) = runOnUiThread {
        Toast.makeText(this, "Connecting to live stream...", Toast.LENGTH_SHORT).show()
    }
    override fun onConnectionSuccess() = runOnUiThread {
        Toast.makeText(this, "LIVE NOW!", Toast.LENGTH_SHORT).show()
    }
    override fun onConnectionFailed(reason: String) = runOnUiThread {
        Toast.makeText(this, "Stream failed: $reason", Toast.LENGTH_LONG).show()
        rtmpCamera2.stopStream()
    }
    override fun onNewBitrate(bitrate: Long) {}
    override fun onDisconnect() = runOnUiThread {
        Toast.makeText(this, "Stream disconnected", Toast.LENGTH_SHORT).show()
    }
    override fun onAuthError() = runOnUiThread {
        Toast.makeText(this, "Auth Error: check Stream Key", Toast.LENGTH_LONG).show()
    }
    override fun onAuthSuccess() = runOnUiThread {
        Toast.makeText(this, "Stream authenticated", Toast.LENGTH_SHORT).show()
    }

    private fun stopSyncServerInternal() {
        syncServerRunning = false
        try { syncServerSocket?.close() } catch (_: Exception) {}
        syncServerSocket = null
    }

    private fun handleSyncClient(socket: Socket) {
        try {
            val reader = BufferedReader(InputStreamReader(socket.getInputStream(), StandardCharsets.UTF_8))
            val out = socket.getOutputStream()
            val req = reader.readLine() ?: run { socket.close(); return }
            var len = 0
            while (true) {
                val line = reader.readLine() ?: break
                if (line.isEmpty()) break
                if (line.lowercase(Locale.US).startsWith("content-length:")) {
                    len = line.substring(15).trim().toIntOrNull() ?: 0
                }
            }
            val body = if (len > 0) {
                val buf = CharArray(len)
                var read = 0
                while (read < len) {
                    val r = reader.read(buf, read, len - read)
                    if (r == -1) break
                    read += r
                }
                String(buf, 0, read)
            } else ""

            val parts = req.split(" ")
            val method = parts.getOrNull(0) ?: "GET"
            val path = parts.getOrNull(1) ?: "/"
            var code = 200
            var resp = "{\"ok\":true}"

            if (path.startsWith("/status")) {
                resp = "{\"ok\":true,\"role\":\"master\"}"
            } else if ("POST".equals(method, true) && path.startsWith("/sync")) {
                if (syncPin.isEmpty() || path.contains("pin=$syncPin")) {
                    lastSyncedJson = body
                    val b64 = Base64.encodeToString(body.toByteArray(StandardCharsets.UTF_8), Base64.NO_WRAP)
                    runOnUiThread {
                        webView.evaluateJavascript("window.onRemoteStateBase64 && window.onRemoteStateBase64('$b64');", null)
                    }
                } else {
                    code = 403; resp = "{\"ok\":false,\"error\":\"invalid_pin\"}"
                }
            }
            val bytes = resp.toByteArray(StandardCharsets.UTF_8)
            val headers = "HTTP/1.1 $code OK\r\nContent-Type: application/json\r\nAccess-Control-Allow-Origin: *\r\nContent-Length: ${bytes.size}\r\nConnection: close\r\n\r\n"
            out.write(headers.toByteArray(StandardCharsets.UTF_8))
            out.write(bytes)
            out.flush()
            socket.close()
        } catch (_: Exception) {
            try { socket.close() } catch (_: Exception) {}
        }
    }

    override fun onDestroy() {
        stopSyncServerInternal()
        if (rtmpCamera2.isStreaming) rtmpCamera2.stopStream()
        if (rtmpCamera2.isOnPreview) rtmpCamera2.stopPreview()
        tts?.stop(); tts?.shutdown()
        super.onDestroy()
    }

    inner class NovaBridge {
        @JavascriptInterface
        fun startNativeCamera(useFront: Boolean) = runOnUiThread {
            pendingUseFront = useFront
            pendingStartPreview = true
            openGlView.visibility = View.VISIBLE
            webView.setBackgroundColor(Color.TRANSPARENT)
            if (openGlView.holder.surface != null && openGlView.holder.surface.isValid && !rtmpCamera2.isOnPreview &&
                ContextCompat.checkSelfPermission(this@MainActivity, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED
            ) {
                try {
                    pendingStartPreview = false
                    rtmpCamera2.startPreview()
                    if (useFront != rtmpCamera2.isFrontCamera) rtmpCamera2.switchCamera()
                } catch (_: Throwable) {
                    pendingStartPreview = true
                }
            } else if (rtmpCamera2.isOnPreview) {
                pendingStartPreview = false
                try {
                    if (useFront != rtmpCamera2.isFrontCamera) rtmpCamera2.switchCamera()
                } catch (_: Exception) {}
            }
        }

        @JavascriptInterface
        fun stopNativeCamera() = runOnUiThread {
            if (rtmpCamera2.isStreaming) rtmpCamera2.stopStream()
            if (rtmpCamera2.isOnPreview) rtmpCamera2.stopPreview()
            openGlView.visibility = View.GONE
            webView.setBackgroundColor(Color.parseColor("#090D16"))
        }

        @JavascriptInterface
        fun updateStreamOverlay(teamLine: String, scoreLine: String, subLine: String) {
            if (!rtmpCamera2.isOnPreview && !rtmpCamera2.isStreaming) return
            runOnUiThread {
                val filter = scoreboardFilter ?: return@runOnUiThread
                try {
                    val bmp = Bitmap.createBitmap(960, 150, Bitmap.Config.ARGB_8888)
                    val canvas = Canvas(bmp)
                    val bg = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.parseColor("#E60B1C3D") }
                    val border = Paint(Paint.ANTI_ALIAS_FLAG).apply {
                        color = Color.parseColor("#00E5FF")
                        style = Paint.Style.STROKE
                        strokeWidth = 5f
                    }
                    val rect = RectF(6f, 6f, 954f, 144f)
                    canvas.drawRoundRect(rect, 20f, 20f, bg)
                    canvas.drawRoundRect(rect, 20f, 20f, border)

                    val pTeam = Paint(Paint.ANTI_ALIAS_FLAG).apply {
                        color = Color.parseColor("#00E5FF")
                        textSize = 28f
                        isFakeBoldText = true
                    }
                    val pScore = Paint(Paint.ANTI_ALIAS_FLAG).apply {
                        color = Color.WHITE
                        textSize = 54f
                        isFakeBoldText = true
                    }
                    val pSub = Paint(Paint.ANTI_ALIAS_FLAG).apply {
                        color = Color.parseColor("#FFB300")
                        textSize = 26f
                        isFakeBoldText = true
                    }
                    canvas.drawText(teamLine.take(36), 30f, 44f, pTeam)
                    canvas.drawText(scoreLine.take(28), 30f, 108f, pScore)
                    canvas.drawText(subLine.take(36), 520f, 102f, pSub)
                    filter.setImage(bmp)
                } catch (_: Throwable) {}
            }
        }

        @JavascriptInterface
        fun startRtmpStream(url: String, key: String) = runOnUiThread {
            val base = url.trim().trimEnd('/')
            val k = key.trim()
            if (base.isEmpty() || k.isEmpty()) {
                Toast.makeText(this@MainActivity, "Enter Server URL & Stream Key", Toast.LENGTH_SHORT).show()
                return@runOnUiThread
            }
            openGlView.visibility = View.VISIBLE
            webView.setBackgroundColor(Color.TRANSPARENT)
            if (!rtmpCamera2.isStreaming) {
                if (rtmpCamera2.prepareAudio() && rtmpCamera2.prepareVideo(1280, 720, 30, 2500 * 1024, 0)) {
                    rtmpCamera2.startStream("$base/$k")
                } else {
                    Toast.makeText(this@MainActivity, "Encoder init failed", Toast.LENGTH_SHORT).show()
                }
            }
        }

        @JavascriptInterface
        fun stopRtmpStream() = runOnUiThread {
            if (rtmpCamera2.isStreaming) rtmpCamera2.stopStream()
        }

        @JavascriptInterface
        fun speak(text: String, langTag: String, rate: Float, pitch: Float) {
            if (!ttsReady || text.isBlank()) return
            val locale = if (langTag.startsWith("en")) {
                if (langTag.contains("IN")) Locale("en", "IN") else Locale.US
            } else Locale("hi", "IN")
            tts?.setLanguage(locale)
            tts?.setSpeechRate(rate.coerceIn(0.5f, 2.0f))
            tts?.setPitch(pitch.coerceIn(0.5f, 2.0f))
            tts?.speak(text, TextToSpeech.QUEUE_ADD, null, "nova_${System.currentTimeMillis()}")
        }

        @JavascriptInterface fun stopSpeaking() { tts?.stop() }
        @JavascriptInterface fun isTtsReady(): Boolean = ttsReady
        @JavascriptInterface fun saveData(key: String, value: String) { prefs.edit().putString(key, value).apply() }
        @JavascriptInterface fun loadData(key: String): String = prefs.getString(key, "") ?: ""
        @JavascriptInterface fun showToast(msg: String) = runOnUiThread {
            Toast.makeText(this@MainActivity, msg, Toast.LENGTH_SHORT).show()
        }
        @JavascriptInterface fun shareText(title: String, content: String) {
            val i = Intent(Intent.ACTION_SEND).apply {
                type = "text/plain"
                putExtra(Intent.EXTRA_SUBJECT, title)
                putExtra(Intent.EXTRA_TEXT, content)
            }
            startActivity(Intent.createChooser(i, title))
        }
        @JavascriptInterface fun setKeepScreenOn(on: Boolean) = runOnUiThread {
            if (on) window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
            else window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        }
        @JavascriptInterface fun setLandscape(on: Boolean) = runOnUiThread {
            requestedOrientation = if (on) ActivityInfo.SCREEN_ORIENTATION_LANDSCAPE else ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
        }
        @JavascriptInterface fun getLocalIp(): String {
            return try {
                val wm = applicationContext.getSystemService(Context.WIFI_SERVICE) as? WifiManager
                val ip = wm?.connectionInfo?.ipAddress ?: 0
                if (ip != 0) Formatter.formatIpAddress(ip) else "Offline / No Wi-Fi"
            } catch (_: Exception) { "Offline / No Wi-Fi" }
        }
        @JavascriptInterface fun getBatteryLevel(): Int {
            return try {
                val st = registerReceiver(null, IntentFilter(Intent.ACTION_BATTERY_CHANGED))
                val l = st?.getIntExtra(BatteryManager.EXTRA_LEVEL, -1) ?: -1
                val s = st?.getIntExtra(BatteryManager.EXTRA_SCALE, -1) ?: -1
                if (l >= 0 && s > 0) (l * 100 / s) else -1
            } catch (_: Exception) { -1 }
        }
        @JavascriptInterface fun isNetworkConnected(): Boolean {
            return try {
                val cm = getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager
                cm?.activeNetworkInfo?.isConnected == true
            } catch (_: Exception) { false }
        }
        @JavascriptInterface fun startSyncServer(pin: String) {
            syncPin = pin.trim()
            if (syncServerRunning) return
            Thread {
                try {
                    syncServerSocket = ServerSocket(8765)
                    syncServerRunning = true
                    showToast("Master Sync Server ON (port 8765)")
                    while (syncServerRunning) {
                        val c = syncServerSocket?.accept() ?: break
                        Thread { handleSyncClient(c) }.start()
                    }
                } catch (e: Exception) {
                    syncServerRunning = false
                }
            }.start()
        }
        @JavascriptInterface fun stopSyncServer() { stopSyncServerInternal() }
        @JavascriptInterface fun pushSyncState(hostIp: String, pin: String, json: String) {
            if (hostIp.isBlank()) return
            Thread {
                try {
                    val conn = URL("http://${hostIp.trim()}:8765/sync?pin=${pin.trim()}").openConnection() as HttpURLConnection
                    conn.requestMethod = "POST"
                    conn.connectTimeout = 2000
                    conn.readTimeout = 2000
                    conn.doOutput = true
                    conn.setRequestProperty("Content-Type", "application/json; charset=utf-8")
                    conn.outputStream.use { it.write(json.toByteArray(StandardCharsets.UTF_8)) }
                    conn.responseCode
                    conn.disconnect()
                } catch (_: Exception) {}
            }.start()
        }
    }
}
