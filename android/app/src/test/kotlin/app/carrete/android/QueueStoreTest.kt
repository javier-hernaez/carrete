package app.carrete.android

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File

class QueueStoreTest {
    @get:Rule val tmp = TemporaryFolder()

    @Test
    fun guarda_copia_y_sobrevive_a_reiniciar() {
        val root = tmp.newFolder("cola")
        val store = QueueStore(root)
        val photo = store.add("foto".byteInputStream(), "IMG-20230415-WA0001.jpg", -1, 1_681_000_000_000, "esp", null, false, "lote")
        val video = store.add("video".byteInputStream(), "VID.mp4", 5, null, "esp", "alb", true, "lote")
        assertEquals("foto", File(photo.file).readText())
        assertEquals(4, photo.size)

        val again = QueueStore(root) // «se reinicia el móvil»
        assertEquals(2, again.pending().size)
        assertEquals(listOf(photo.id), again.pending { !it.isVideo }.map { it.id })
        assertEquals("alb", again.all().first { it.id == video.id }.albumId)

        again.finish(photo, QueueItem.DONE)
        assertFalse(File(photo.file).exists()) // la copia temporal se borra al terminar
        again.finish(video, QueueItem.DUPLICATE)
        assertEquals(QueueStore.Summary(1, 1, 0, 0), again.summary("lote"))
        again.forgetFinished()
        assertTrue(again.all().isEmpty())
    }

    @Test
    fun recuerda_por_que_fallaron_y_olvida_lo_que_salio_bien() {
        val store = QueueStore(tmp.newFolder("fallos"))
        val good = store.add("a".byteInputStream(), "a.jpg", 1, null, "esp", null, false, "lote")
        val bad = store.add("b".byteInputStream(), "b.tiff", 1, null, "esp", null, false, "lote")
        store.finish(good, QueueItem.DONE)
        store.finish(bad, QueueItem.FAILED, "No es una foto admitida")
        store.forgetFinished()
        assertTrue(store.all().isEmpty())
        assertEquals(listOf(QueueStore.Failure("b.tiff", "No es una foto admitida")), store.failures())
        store.clearFailures()
        assertTrue(store.failures().isEmpty())
    }

    @Test
    fun una_copia_cortada_no_deja_restos() {
        val root = tmp.newFolder("cortada")
        val broken = object : java.io.InputStream() {
            override fun read(): Int = throw java.io.IOException("sin espacio")
        }
        try {
            QueueStore(root).add(broken, "a.mp4", 1, null, "esp", null, true, "lote")
        } catch (e: java.io.IOException) {
            // esperado
        }
        assertEquals(0, File(root, "files").listFiles()!!.size)
    }

    @Test
    fun apagar_la_copia_automatica_solo_quita_lo_suyo() {
        val store = QueueStore(tmp.newFolder("auto"))
        val chosen = store.add("a".byteInputStream(), "a.jpg", 1, null, "esp", null, false, "lote")
        store.addReference("content://media/1", "b.jpg", 1, null, "esp", null, false, "auto", null, auto = true)
        assertTrue(QueueStore(File(tmp.root, "auto")).all().any { it.auto })
        store.dropAuto()
        assertEquals(listOf(chosen.id), store.all().map { it.id })
    }

    @Test
    fun huella_sha256() {
        val file = tmp.newFile().apply { writeText("abc") }
        assertEquals("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad", QueueStore.sha256(file))
    }
}
