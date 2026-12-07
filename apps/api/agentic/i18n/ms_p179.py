"""Malay for P179c (Microsoft 365 Copilot uses the person's work account; clear reasons)."""

MS_P179: dict[str, str] = {
    "Microsoft 365 Copilot works only with a work or school account, and the Microsoft account "
    "connected here is a personal one (Outlook.com, Hotmail). Add your work account with Add "
    "another Microsoft account, then press Allow Copilot on it. Your AI keeps using the office's "
    "AI engines meanwhile.": (
        "Microsoft 365 Copilot hanya berfungsi dengan akaun kerja atau sekolah, dan akaun "
        "Microsoft yang disambungkan di sini ialah akaun peribadi (Outlook.com, Hotmail). Tambah "
        "akaun kerja anda melalui Tambah akaun Microsoft lain, kemudian tekan Benarkan Copilot "
        "padanya. Sementara itu, AI anda terus menggunakan enjin AI pejabat."
    ),
    "Microsoft 365 Copilot was not allowed. Your Microsoft 365 admin must add these delegated "
    "Microsoft Graph permissions to this app and grant admin consent (Microsoft Entra admin "
    "center > App registrations > API permissions > Grant admin consent): {scopes}. Then press "
    "Allow Copilot again. Your sign-in and mail keep working, and your AI uses the office's AI "
    "engines meanwhile.": (
        "Microsoft 365 Copilot tidak dibenarkan. Pentadbir Microsoft 365 anda mesti menambah "
        "kebenaran Microsoft Graph (delegated) ini pada aplikasi ini dan memberi persetujuan "
        "pentadbir (Microsoft Entra admin center > App registrations > API permissions > Grant "
        "admin consent): {scopes}. Kemudian tekan Benarkan Copilot sekali lagi. Log masuk dan "
        "e-mel anda terus berfungsi, dan AI anda menggunakan enjin AI pejabat sementara itu."
    ),
}
