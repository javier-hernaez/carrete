package app.carrete.android

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class AppLockTest {
    @Test
    fun neverLocksWhenDisabled() {
        assertFalse(AppLock.shouldLockOnReturn(enabled = false, leftAt = null, now = 1_000_000))
        assertFalse(AppLock.shouldLockOnReturn(enabled = false, leftAt = 0, now = 1_000_000))
    }

    @Test
    fun comingBackSoonDoesNotLock() {
        assertFalse(AppLock.shouldLockOnReturn(enabled = true, leftAt = 100_000, now = 100_000 + AppLock.GRACE_MS))
    }

    @Test
    fun comingBackAfterTheGracePeriodLocks() {
        assertTrue(AppLock.shouldLockOnReturn(enabled = true, leftAt = 100_000, now = 100_001 + AppLock.GRACE_MS))
    }

    @Test
    fun locksWhenItIsUnknownWhenTheAppWasLeft() {
        assertTrue(AppLock.shouldLockOnReturn(enabled = true, leftAt = null, now = 5))
    }
}
