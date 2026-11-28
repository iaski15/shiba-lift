package com.shibalift.wear

import android.content.Context
import android.net.Uri
import android.os.Handler
import android.os.Looper
import com.google.android.gms.wearable.DataClient
import com.google.android.gms.wearable.DataMapItem
import com.google.android.gms.wearable.PutDataMapRequest
import com.google.android.gms.wearable.Wearable
import org.json.JSONArray
import org.json.JSONObject

// All calls and task callbacks run on the main thread. Keep one action in transit so the phone's
// cumulative ack cannot skip an older tap when Data Layer delivers separate items out of order.
internal object WatchOutbox {
    private val main = Handler(Looper.getMainLooper())
    private var instance: Queue? = null

    private fun queue(context: Context) = instance ?: Queue(context.applicationContext).also { instance = it }

    fun resume(context: Context) = queue(context).flush()

    fun acknowledge(context: Context, id: Long) {
        // WearableListenerService may invoke callbacks on a background thread.
        main.post { queue(context).acknowledge(id) }
    }

    fun add(context: Context, action: JSONObject) = queue(context).add(action)

    private class Queue(context: Context) {
        private val data = Wearable.getDataClient(context)
        private val prefs = context.getSharedPreferences("watch_outbox", Context.MODE_PRIVATE)
        private var lastId = prefs.getLong("last_id", 0)
        private var ack = prefs.getLong("ack", 0)
        private var receivedAck = ack
        private var pending = JSONArray(prefs.getString("pending", "[]") ?: "[]").let { stored ->
            List(stored.length()) { stored.getJSONObject(it) }
        }
        private var flushing = false
        private var published: Long? = null
        private val retry = Runnable { flush() }

        fun add(action: JSONObject): Boolean {
            val id = maxOf(System.currentTimeMillis(), lastId + 1, receivedAck + 1)
            val entry = JSONObject(action.toString()).put("id", id)
            val next = pending + entry
            if (!save(next, id, ack)) return false
            pending = next
            lastId = id
            flush()
            return true
        }

        fun acknowledge(id: Long) {
            receivedAck = maxOf(receivedAck, id)
            flush()
        }

        private fun save(entries: List<JSONObject>, id: Long, acknowledged: Long) = prefs.edit()
            .putString("pending", JSONArray(entries).toString())
            .putLong("last_id", id)
            .putLong("ack", acknowledged)
            .commit()

        private fun scheduleRetry() {
            main.removeCallbacks(retry)
            main.postDelayed(retry, 3000)
        }

        fun flush() {
            if (receivedAck > ack) {
                val next = pending.dropWhile { it.getLong("id") <= receivedAck }
                if (!save(next, lastId, receivedAck)) {
                    scheduleRetry()
                    return
                }
                pending = next
                ack = receivedAck
            }
            if (flushing) return
            main.removeCallbacks(retry)
            val inTransit = published
            if (inTransit != null && inTransit > ack && pending.firstOrNull()?.getLong("id") == inTransit) return
            flushing = true
            data.getDataItems(Uri.parse("wear://*${MainActivity.ACTIONS}"), DataClient.FILTER_PREFIX)
                .addOnSuccessListener { items ->
                    val head = pending.firstOrNull()
                    val headId = head?.getLong("id")
                    var waitingForLegacy = false
                    try {
                        for (item in items) {
                            val id = item.uri.lastPathSegment?.toLongOrNull() ?: continue
                            if (id <= ack) {
                                data.deleteDataItems(item.uri)
                            } else if (headId != null && id < headId) {
                                val legacyId = runCatching {
                                    val json = DataMapItem.fromDataItem(item).dataMap.getString("json")
                                    JSONObject(json ?: "{}").optLong("id")
                                }.getOrNull()
                                if (legacyId == id) waitingForLegacy = true
                            }
                        }
                    } finally {
                        items.release()
                    }
                    // Leave pre-upgrade items with an acknowledgment still outstanding in Data Layer.
                    if (head == null || headId == null || waitingForLegacy) {
                        flushing = false
                        return@addOnSuccessListener
                    }
                    val request = PutDataMapRequest.create("${MainActivity.ACTIONS}$headId")
                        .apply { dataMap.putString("json", head.toString()) }
                    data.putDataItem(request.asPutDataRequest().setUrgent())
                        .addOnSuccessListener {
                            published = headId
                            flushing = false
                            if (ack >= headId) flush()
                        }
                        .addOnFailureListener {
                            flushing = false
                            scheduleRetry()
                        }
                }
                .addOnFailureListener {
                    flushing = false
                    scheduleRetry()
                }
        }
    }
}
