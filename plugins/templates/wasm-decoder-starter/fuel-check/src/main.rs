//! Runs one decode the way refern does and prints the fuel it used:
//!
//!   cargo run --release --manifest-path fuel-check/Cargo.toml -- \
//!     decoder.wasm <file> [max_edge]
//!
//! A fresh Wasmtime store per decode, no imports, 500,000,000 instructions of
//! fuel, 128 MiB of memory, the settings as `{}`. `max_edge` defaults to
//! 2560, what refern passes. Exits with 1 when the decode traps (for
//! example, out of fuel). Keep your largest files well under 100%.

use std::process::ExitCode;
use wasmtime::{Config, Engine, Instance, Module, Store, StoreLimits, StoreLimitsBuilder};

const FUEL: u64 = 500_000_000;
const MAX_MEMORY: usize = 128 * 1024 * 1024;

struct Limits(StoreLimits);

fn main() -> ExitCode {
    let args: Vec<String> = std::env::args().collect();
    if args.len() < 3 {
        eprintln!("Use: fuel-check <decoder.wasm> <file> [max_edge]");
        return ExitCode::from(2);
    }
    match run(
        &args[1],
        &args[2],
        args.get(3).map_or(Ok(2560), |e| e.parse()),
    ) {
        Ok(true) => ExitCode::SUCCESS,
        Ok(false) => ExitCode::FAILURE,
        Err(e) => {
            eprintln!("{e}");
            ExitCode::from(2)
        }
    }
}

fn run(
    wasm: &str,
    file: &str,
    max_edge: Result<u32, std::num::ParseIntError>,
) -> Result<bool, Box<dyn std::error::Error>> {
    let max_edge = max_edge?;
    let input = std::fs::read(file)?;
    let mut config = Config::new();
    config.consume_fuel(true);
    let engine = Engine::new(&config)?;
    let module = Module::new(&engine, std::fs::read(wasm)?)?;
    if let Some(import) = module.imports().next() {
        return Err(format!(
            "the decoder imports {}::{}; refern refuses any import",
            import.module(),
            import.name()
        )
        .into());
    }
    let limits = StoreLimitsBuilder::new()
        .memory_size(MAX_MEMORY)
        .table_elements(10_000)
        .instances(1)
        .memories(1)
        .tables(1)
        .build();
    let mut store = Store::new(&engine, Limits(limits));
    store.limiter(|limits| &mut limits.0);
    store.set_fuel(FUEL)?;
    let instance = Instance::new(&mut store, &module, &[])?;
    let memory = instance
        .get_memory(&mut store, "memory")
        .ok_or("no exported memory")?;
    let alloc = instance.get_typed_func::<u32, u32>(&mut store, "refern_alloc")?;
    let decode =
        instance.get_typed_func::<(u32, u32, u32, u32, u32), u64>(&mut store, "refern_decode")?;

    let put =
        |store: &mut Store<Limits>, bytes: &[u8]| -> Result<u32, Box<dyn std::error::Error>> {
            if bytes.is_empty() {
                return Ok(0);
            }
            let ptr = alloc.call(&mut *store, bytes.len() as u32)?;
            memory.write(&mut *store, ptr as usize, bytes)?;
            Ok(ptr)
        };
    let cfg = b"{}";
    let in_ptr = put(&mut store, &input)?;
    let cfg_ptr = put(&mut store, cfg)?;
    let before = store.get_fuel()?;
    let result = decode.call(
        &mut store,
        (
            in_ptr,
            input.len() as u32,
            max_edge,
            cfg_ptr,
            cfg.len() as u32,
        ),
    );
    let used = before - store.get_fuel()?;
    let share = used as f64 * 100.0 / FUEL as f64;
    match result {
        Ok(packed) => {
            let at = (packed & 0xFFFF_FFFF) as usize;
            let data = memory.data(&store);
            let field = |i: usize| -> u32 {
                data.get(at + i * 4..at + i * 4 + 4)
                    .map_or(0, |b| u32::from_le_bytes([b[0], b[1], b[2], b[3]]))
            };
            let status = ["ok", "unsupported", "corrupt"]
                .get(field(0) as usize)
                .copied()
                .unwrap_or("unknown");
            println!(
                "{status}: {}x{} preview, fuel {used} of {FUEL} ({share:.0}%), memory {} MiB",
                field(1),
                field(2),
                memory.data_size(&store) >> 20
            );
            Ok(true)
        }
        Err(trap) => {
            println!("trap after {used} fuel ({share:.0}%): {trap:#}");
            Ok(false)
        }
    }
}
