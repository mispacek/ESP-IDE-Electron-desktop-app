MicroPython WebAssembly, PyScript variant
=========================================

This is the port of MicroPython to WebAssembly, with additions
to support PyScript.

Vendored release: `@micropython/micropython-webassembly-pyscript@1.29.0-6`.
The JavaScript wrapper and WASM binary are unmodified upstream files.
The npm archive was verified against its registry SHA-512 integrity value.

Source package:
https://registry.npmjs.org/@micropython/micropython-webassembly-pyscript/-/micropython-webassembly-pyscript-1.29.0-6.tgz

SHA-256:

- `micropython.mjs`: `26cc7a99064a16518ab9a695e848efb248bfce504aee56ae73b2af35f3dcbf8b`
- `micropython.wasm`: `d5913c9327072e71d3e7a2e9384ea326f7d784bcc2f50a01b602c52bd2bdcafd`

When updating, replace both runtime files and `package.json` together, update
`RUNTIME_VERSION` in `../worker.js`, and bump the IDE's `APP_VERSION` so the
versioned URL chain fetches the new wrapper and binary. Run the simulator and
debugger tests, then verify the embedded simulator in a browser before deployment.
