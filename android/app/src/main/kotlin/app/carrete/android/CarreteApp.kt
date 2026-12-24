package app.carrete.android

import android.app.Application
import kotlin.concurrent.thread

class CarreteApp : Application() {
    override fun onCreate() {
        super.onCreate()
        UploadWorker.ensureChannel(this)
        ResumeWorker.schedule(this)
        // El aviso de «hay una foto nueva» que arranca la app desde cero se pierde (WorkManager reprograma sus
        // tareas al empezar), así que se mira la galería siempre, venga de donde venga el arranque.
        if (AppSettings(this).backupSpace != null) {
            thread(name = "copia-automatica") {
                BackupWorker.arm(this)
                AutoBackup(this).kick()
            }
        }
    }
}
