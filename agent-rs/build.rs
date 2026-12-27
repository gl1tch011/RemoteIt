fn main() {
    #[cfg(windows)]
    {
        let mut res = winresource::WindowsResource::new();
        for candidate in [
            "../server/assets/remoteit.ico",
            "../backup/python-server/assets/remoteit.ico",
        ] {
            let ico_path = std::path::Path::new(candidate);
            if ico_path.exists() {
                println!("cargo:rerun-if-changed={}", candidate);
                if let Some(p) = ico_path.to_str() {
                    res.set_icon(p);
                }
                break;
            }
        }
        res.set("ProductName", "RemoteIt Desktop");
        res.set("FileDescription", "RemoteIt Desktop Agent — Control your PC from your phone");
        res.set("LegalCopyright", "Copyright (c) 2026 gl1tch011 (MIT License)");
        let _ = res.compile();
    }
}
