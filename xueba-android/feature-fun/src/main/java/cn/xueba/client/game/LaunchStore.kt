package cn.xueba.client.game

import java.io.File
import java.nio.file.Files
import java.nio.file.NoSuchFileException
import java.nio.file.StandardCopyOption
import kotlinx.serialization.json.*

class LaunchStore(private val privateDir: File) {
    private val launchFile get() = File(privateDir, "fun_launch.json")

    fun write(payload: JsonObject) {
        validate(payload)
        val tmp = File.createTempFile("fun_launch", ".tmp", privateDir)
        try {
            tmp.writeText(payload.toString())
            Files.move(tmp.toPath(), launchFile.toPath(), StandardCopyOption.ATOMIC_MOVE,
                StandardCopyOption.REPLACE_EXISTING)
        } finally {
            tmp.delete()
        }
    }

    fun consume(): JsonObject {
        // Claim the published payload atomically. A new launch can already publish its own file.
        val claimed = File.createTempFile("forest_read", ".tmp", privateDir)
        try {
            try {
                Files.move(launchFile.toPath(), claimed.toPath(), StandardCopyOption.ATOMIC_MOVE,
                    StandardCopyOption.REPLACE_EXISTING)
            } catch (e: NoSuchFileException) {
                throw IllegalStateException("launch_missing", e)
            }
            val text = claimed.bufferedReader().use { reader ->
                Files.delete(claimed.toPath())
                reader.readText()
            }
            return Json.parseToJsonElement(text).jsonObject.also(::validate)
        } finally {
            Files.deleteIfExists(claimed.toPath())
        }
    }

    fun clear() { Files.deleteIfExists(launchFile.toPath()) }

    private fun JsonObject.number(key: String): Int = getValue(key).jsonPrimitive.run {
        require(!isString)
        int
    }

    private fun validate(p: JsonObject) {
        listOf("userId", "session", "apiBase", "locale", "buildInfo").forEach {
            require(p[it]?.jsonPrimitive?.let { value -> value.isString && value.content.isNotBlank() } == true)
        }
        require(p.getValue("trainerId").jsonPrimitive.content in setOf("blue", "orange", "green", "purple"))
        require(p.getValue("skinId").jsonPrimitive.content in setOf("classic", "knight"))
        require(p.getValue("deviceTier").jsonPrimitive.content in setOf("low", "medium", "high"))
        p["entry"]?.let { require(it is JsonPrimitive && it.isString && it.content in setOf("forest", "plaza")) }
        val sprite = p.getValue("activeSprite").jsonObject
        require(sprite.number("cardNo") > 0 && sprite.number("level") > 0)
        val insets = p.getValue("safeArea").jsonObject
        require(listOf("top", "right", "bottom", "left").all { insets.number(it) >= 0 })
        require("tutorial" !in p)
    }
}
