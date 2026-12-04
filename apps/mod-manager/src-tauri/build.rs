fn main() {
    // intel_tex_2 (BC7 compression) contains C++ objects; on Linux the linker
    // needs the C++ runtime for them (`__gxx_personality_v0`).
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("linux") {
        println!("cargo:rustc-link-lib=dylib=stdc++");
    }
    tauri_build::build();
}
