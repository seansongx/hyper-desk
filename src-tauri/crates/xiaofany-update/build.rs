fn main() {
    println!("cargo:rerun-if-changed=build.rs");
    // 测试程序会导入 comctl32 v6 才有的函数，没有这份清单时在 Windows 上启动即失败
    // （STATUS_ENTRYPOINT_NOT_FOUND）。只作用于本模块的集成测试，不影响使用它的软件。
    if std::env::var("CARGO_CFG_TARGET_ENV").as_deref() == Ok("msvc") {
        println!("cargo:rustc-link-arg-tests=/MANIFEST:EMBED");
        println!(
            "cargo:rustc-link-arg-tests=/MANIFESTDEPENDENCY:type='win32' name='Microsoft.Windows.Common-Controls' version='6.0.0.0' processorArchitecture='*' publicKeyToken='6595b64144ccf1df' language='*'"
        );
    }
}
