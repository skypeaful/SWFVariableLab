<<<<<<< HEAD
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
=======
# AwayFL integration and compatibility notes

## Runtime model

The app uses the official `@awayfl/awayfl-player` package directly and assigns `AVMPlayer` as the player constructor. It does **not** subclass or monkey-patch AVMPlayer, AVM1Object, ASObject, AVM1 callable prototypes, JIT-generated fields, or AVM2 settings.

The reference tester is the public [AwayFL SWF Tester](https://awayfl.org/swf-tester/). Its public page is a tester wrapper; this project does not claim to reproduce its private/internal source code. The integration goal is to leave the underlying AwayFL runtime behavior untouched.

## Variable discovery

Variable discovery is a bounded JavaScript reflection snapshot of the live player, root and AVM handler after the user starts a SWF or explicitly presses **Dò lại**. The scanner:

- reads own data descriptors and does not invoke ordinary property getters during enumeration;
- traverses a bounded number of objects, keys, collection entries and display-list children;
- runs once on request, not continuously while the SWF is playing;
- never wraps or redefines a property descriptor merely to observe it.

The app can read/edit only values exposed as reachable JavaScript object fields or supported collection entries. It cannot guarantee discovery of AVM1 scope internals, AVM2 private/local/register/operand-stack values, inaccessible traits, or properties that AwayFL does not expose as ordinary reachable data.

## Editing and locks

An explicit edit writes through the discovered JavaScript property/collection reference. A variable lock is opt-in and only starts a 300 ms re-apply timer while at least one lock exists. No lock timer runs in ordinary playback. Because this is not a VM write barrier, a lock is best-effort and may not cover values held only in VM locals or cached in inaccessible runtime state.

## Performance guarantees and limits

The new build removes the previous global AVM1/AVM2 hooks and the 900 ms recursive whole-runtime scan. The remaining 1.5 second refresh reads only already-discovered visible rows; it does not enumerate the object graph. Manual scans remain bounded and may still take time on unusually large SWFs, but they do not permanently alter AwayFL's prototypes or JIT field descriptors.
>>>>>>> c3bc917 (Remove invasive AwayFL hooks and optimize runtime scanning)
