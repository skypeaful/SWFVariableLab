# AwayFL source-level integration notes

The application imports the released packages but does not vendor or edit AwayFL's source files.

## Player integration

- Player repository: https://github.com/awayfl/awayfl-player
- Runtime package: `@awayfl/awayfl-player`
- The app subclasses `AVMPlayer`, starts the SWF with `load()`, and waits for `loaderComplete`.

## AVM1 hook points

- AVM1 repository: https://github.com/awayfl/avm1
- `index.ts` exports `AVM1Object` and `AVM1ContextImpl`.
- `lib/interpreter.ts`: `avm1_0x1C_ActionGetVariable` resolves the variable and obtains its value via the resolved scope/property path; `avm1_0x1D_ActionSetVariable` commits using `resolved.scope.alPut(resolved.propertyName, value)`.
- `lib/runtime/AVM1Object.ts`: `alGet()` reads the stored descriptor; `alPut()` writes it.
- The app patches `AVM1Object.prototype.alGet/alPut`. These are the actual shared runtime storage accessors used by the normal GetVariable/SetVariable path; they are also used by AVM1 member/property opcodes, so these events are labeled as shared access-layer events rather than claiming opcode-perfect attribution.
- The interpreter checks for `__get__<variable>` before normal GetVariable resolution and `__set__<variable>` before normal SetVariable resolution. When `alGet()` returns an AVM1 callable with `alCall()`, the app dynamically wraps that callable prototype, captures the getter return value and substitutes locked setter arguments. A raw JavaScript function without `alCall()` is not intercepted by this dynamic AVM1Function hook.

## AVM2 hook points

- AVM2 repository: https://github.com/awayfl/avm2
- `index.ts` exports `ASObject` and `Settings`.
- `lib/nat/ASObject.ts`: `axResolveMultiname`, `axGetProperty`, `axSetProperty`, `axGetSlot`, `axSetSlot`, `axGetPublicProperty`, and `axSetPublicProperty` provide the metaobject/trait entry points used by runtime property access.
- `lib/Settings.ts`: `CHEK_TRAIT_GET_CALL`, `CHEK_TRAIT_FIND_PROP`, and `CHEK_TRAIT_SET` control certain JIT trait-specialized paths.
- `lib/jit.ts`: generated code can directly read a mangled property such as `$Bgname`, so wrapping only `axGetProperty/axSetProperty` would miss some accesses. The app wraps configurable instance field descriptors with accessors after runtime objects become reachable, and also wraps fields as soon as a `axSetProperty/axSetSlot` path creates them.

## Hook scope

This is an application-level instrumentation layer around the installed AwayFL classes. It does not patch the npm package files or alter AVM1/AVM2 bytecode. It cannot expose AVM locals/registers/operand-stack values that are not represented as object properties or traits, and it cannot guarantee access to non-configurable/read-only fields or objects not reachable by the inspector.
