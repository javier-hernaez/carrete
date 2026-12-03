package app.carrete.android

import androidx.work.WorkInfo.State
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class ResumeWorkerTest {
    @Test
    fun reanuda_si_queda_algo_y_no_se_esta_subiendo() {
        assertTrue(ResumeWorker.shouldKick(3, emptyList())) // el trabajo falló o se perdió
        assertTrue(ResumeWorker.shouldKick(3, listOf(State.ENQUEUED))) // esperando un reintento
        assertTrue(ResumeWorker.shouldKick(1, listOf(State.SUCCEEDED, State.FAILED)))
    }

    @Test
    fun no_interrumpe_ni_lanza_en_vano() {
        assertFalse(ResumeWorker.shouldKick(3, listOf(State.RUNNING)))
        assertFalse(ResumeWorker.shouldKick(0, emptyList()))
        assertFalse(ResumeWorker.shouldKick(0, listOf(State.ENQUEUED)))
    }
}
