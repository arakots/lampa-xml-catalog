# Lampac Пуск 2.0.1

Приложение для Android (arm64, от 8.0): ставит и запускает сервер [Lampac NextGen](https://github.com/lampac-nextgen/lampac) прямо на телефоне, без Termux и root.
Самого Lampac в APK нет, приложение скачивает его с GitHub при установке.

SHA-256: `a301788bb3a40c82af8ab400c21e9029fa6e551c4f03e9ede0fe40781f72e00e`

Внутри есть программы из пакетов Termux без изменений: proot 5.1.107.106 (GPL-2.0), libtalloc 2.6.0 и libandroid-shmem 0.7.
Исходники: [termux/proot](https://github.com/termux/proot), [talloc](https://talloc.samba.org), [termux/libandroid-shmem](https://github.com/termux/libandroid-shmem),
сборка — [termux-packages](https://github.com/termux/termux-packages).
