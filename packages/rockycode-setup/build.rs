// Gives the Windows program its icon and file details, as Explorer and the Start menu show them.
fn main() {
    println!("cargo:rerun-if-changed=assets/icon.ico");
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("windows") {
        let mut res = winresource::WindowsResource::new();
        res.set_icon("assets/icon.ico")
            .set("ProductName", "RockyCode")
            .set("FileDescription", "RockyCode Setup")
            .set("CompanyName", "RockyCode")
            .set("OriginalFilename", "rockycode-setup.exe");
        if let Err(error) = res.compile() {
            panic!("could not add the Windows icon: {error}");
        }
    }
}
