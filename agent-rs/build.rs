fn main() {
    #[cfg(windows)]
    {
        let mut res = winresource::WindowsResource::new();
        let ico_path = std::path::Path::new("../server/assets/remoteit.ico");
        if ico_path.exists() {
            res.set_icon(ico_path.to_str().unwrap());
        }
        res.set("ProductName", "RemoteIt Desktop");
        res.set("FileDescription", "RemoteIt Desktop Agent — Control your PC from your phone");
        res.set("LegalCopyright", "Copyright (c) 2026 gl1tch011 (MIT License)");
        let _ = res.compile();
    }
}
