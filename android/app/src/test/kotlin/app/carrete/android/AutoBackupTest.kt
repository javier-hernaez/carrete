package app.carrete.android

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File

class AutoBackupTest {
    @get:Rule val tmp = TemporaryFolder()

    private fun item(id: Long, folder: String, name: String) = GalleryItem(id, "$id.jpg", 1, null, 0, folder, name, false)

    @Test
    fun la_camara_va_primero_y_luego_las_carpetas_con_mas_fotos() {
        val folders = Gallery.group(
            listOf(item(1, "9", "WhatsApp Images"), item(2, "9", "WhatsApp Images"), item(3, "5", "Camera"), item(4, "7", "")),
        )
        assertEquals(listOf("Camera", "WhatsApp Images", "Sin carpeta"), folders.map { it.name })
        assertEquals(2, folders[1].count)
    }

    @Test
    fun recuerda_lo_visto_hasta_que_android_rehace_su_indice() {
        val file = File(tmp.root, "copia/vistas.txt")
        val seen = SeenStore(file)
        assertTrue(seen.load("v1").isEmpty())
        seen.add(listOf(1, 2))
        seen.add(emptyList())
        assertEquals(setOf(1L, 2L), SeenStore(file).load("v1"))
        assertTrue(SeenStore(file).load("v2").isEmpty()) // los números ya no son los mismos
    }

    @Test
    fun con_datos_moviles_esperan_los_videos_y_la_copia_automatica() {
        fun q(video: Boolean, auto: Boolean) =
            QueueItem("i", "f", "n", 1, null, "esp", null, video, batch = "b", auto = auto)
        fun allowed(q: QueueItem, metered: Boolean = true, videos: Boolean = true, backup: Boolean = true) =
            UploadWorker.allowed(q, metered, videos, backup)
        assertTrue(allowed(q(video = false, auto = false)))
        assertFalse(allowed(q(video = true, auto = false)))
        assertFalse(allowed(q(video = false, auto = true)))
        assertTrue(allowed(q(video = false, auto = true), backup = false))
        assertFalse(allowed(q(video = true, auto = true), backup = false))
        assertTrue(allowed(q(video = true, auto = true), metered = false))
    }

    @Test
    fun el_puente_solo_acepta_lo_que_espera() {
        val id = "11111111-1111-7111-8111-111111111111"
        assertEquals(
            BackupRequest(id, setOf("-1739773001"), true),
            Bridge.parseBackup("""{"spaceId":"$id","folders":["-1739773001"],"includeOld":true}"""),
        )
        assertNull(Bridge.parseBackup("""{"spaceId":"$id","folders":[]}"""))
        assertNull(Bridge.parseBackup("""{"spaceId":"../me","folders":["1"]}"""))
        assertNull(Bridge.parseBackup("no es json"))
        assertEquals(listOf(SharedMedia(id, true)), Bridge.parseShared("""[{"id":"$id","kind":"video"}]"""))
        assertTrue(Bridge.parseShared("""[{"id":"../../admin","kind":"photo"}]""").isEmpty())
    }

    @Test
    fun solo_se_abren_pantallas_conocidas() {
        assertNotNull(MainActivity.allowedPath("/subir"))
        assertNull(MainActivity.allowedPath("//otro.example"))
        assertNull(MainActivity.allowedPath("/api/v1/auth/logout"))
        assertNull(MainActivity.allowedPath("/albumes/../api/v1/auth/logout"))
        assertNull(MainActivity.allowedPath(null))
    }

    @Test
    fun ofrece_actualizar_una_vez_al_dia() {
        val day = 24 * 60 * 60 * 1000L
        assertTrue(Updater.shouldAsk(5, 4, 0, day))
        assertFalse(Updater.shouldAsk(5, 4, day, day + 1000))
        assertTrue(Updater.shouldAsk(5, 4, day, 2 * day))
        assertFalse(Updater.shouldAsk(4, 4, 0, day))
        assertFalse(Updater.shouldAsk(null, 4, 0, day))
    }
}
