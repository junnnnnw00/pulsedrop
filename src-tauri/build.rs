use std::path::PathBuf;
use std::process::Command;

fn main() {
    link_clang_runtime();
    tauri_build::build()
}

/// The audio-capture crate compiles Objective-C that uses `@available(macOS 14.2, *)`. Clang turns
/// that into a call to `__isPlatformVersionAtLeast`, which lives in clang's runtime library
/// (libclang_rt.osx.a). rustc links with `-nodefaultlibs`, so that library has to be named here,
/// otherwise the link fails with "Undefined symbols: ___isPlatformVersionAtLeast".
fn link_clang_runtime() {
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() != Ok("macos") {
        return;
    }
    let mut dirs: Vec<PathBuf> = Vec::new();
    // `clang --print-search-dirs` → "libraries: =/…/usr/lib/clang/<ver>[:…]"
    if let Ok(out) = Command::new("clang").arg("--print-search-dirs").output() {
        for line in String::from_utf8_lossy(&out.stdout).lines() {
            if let Some(rest) = line.strip_prefix("libraries: =") {
                for d in rest.split(':') {
                    dirs.push(PathBuf::from(d).join("lib").join("darwin"));
                }
            }
        }
    }
    // fallback: the resource dir (same place on current toolchains)
    if let Ok(out) = Command::new("clang").arg("--print-resource-dir").output() {
        let d = String::from_utf8_lossy(&out.stdout).trim().to_string();
        if !d.is_empty() {
            dirs.push(PathBuf::from(d).join("lib").join("darwin"));
        }
    }
    for d in dirs {
        if d.join("libclang_rt.osx.a").exists() {
            println!("cargo:rustc-link-search=native={}", d.display());
            println!("cargo:rustc-link-lib=static=clang_rt.osx");
            return;
        }
    }
    println!("cargo:warning=libclang_rt.osx.a not found; the link may fail on ___isPlatformVersionAtLeast");
}
