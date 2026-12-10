import { CFunction, dlopen, type FFITypeOrString, JSCallback, type Pointer, ptr } from "bun:ffi";

/** An Objective-C object, class or selector; `null` is `nil`. */
export type Id = Pointer | null;

/** A method added to a class defined at runtime: its selector, type encoding and body. */
export interface MethodDefinition {
	selector: string;
	/** The Objective-C type encoding, such as `v@:@` for a method taking one object. */
	types: string;
	args: FFITypeOrString[];
	returns: FFITypeOrString;
	/** Called with the receiver, the selector and the method's own arguments. */
	body: (...args: never[]) => unknown;
}

/** A NUL-terminated C string, alive for the call it is passed to. */
function cString(text: string): Pointer {
	return ptr(Buffer.from(`${text}\0`, "utf8"));
}

/**
 * The Objective-C runtime through `bun:ffi`, with AppKit loaded, on macOS only. Loaded on first
 * use, since `libobjc` exists nowhere else.
 */
function load() {
	const runtime = dlopen("/usr/lib/libobjc.A.dylib", {
		objc_getClass: { args: ["ptr"], returns: "ptr" },
		sel_registerName: { args: ["ptr"], returns: "ptr" },
		objc_allocateClassPair: { args: ["ptr", "ptr", "u64"], returns: "ptr" },
		objc_registerClassPair: { args: ["ptr"], returns: "void" },
		class_addMethod: { args: ["ptr", "ptr", "ptr", "ptr"], returns: "bool" },
		objc_autoreleasePoolPush: { args: [], returns: "ptr" },
		objc_autoreleasePoolPop: { args: ["ptr"], returns: "void" },
		// Called only through `CFunction`s cast to each method's exact type, never directly.
		objc_msgSend: { args: [], returns: "void" },
	});
	// Loading AppKit registers its classes with the runtime.
	dlopen("/System/Library/Frameworks/AppKit.framework/AppKit", {
		NSApplicationLoad: { args: [], returns: "bool" },
	});
	// Every loaded symbol carries its address as `ptr`, which Bun's types leave out.
	const msgSend = (runtime.symbols.objc_msgSend as unknown as { ptr: Pointer | null }).ptr;
	if (!msgSend) throw new Error("objc_msgSend isn't in libobjc");
	return { symbols: runtime.symbols, msgSend };
}
let loaded: ReturnType<typeof load> | undefined;
function objc() {
	loaded ??= load();
	return loaded;
}

/** A `ptr` return as an `Id`: Bun's types allow a `bigint`, which it gives only on 32-bit hosts. */
function asId(value: Pointer | bigint | null): Id {
	return value as Id;
}

export function cls(name: string): Id {
	return asId(objc().symbols.objc_getClass(cString(name)));
}

export function sel(name: string): Id {
	return asId(objc().symbols.sel_registerName(cString(name)));
}

/**
 * `objc_msgSend` with one exact C type: arm64 passes a variadic call's arguments differently, so
 * each call shape needs its own prototype. `args` and `returns` follow the receiver and selector.
 */
export function messageShape<Args extends unknown[], Result>(
	args: FFITypeOrString[],
	returns: FFITypeOrString,
): (receiver: Id, selector: string, ...rest: Args) => Result {
	let call: ReturnType<typeof CFunction> | undefined;
	return (receiver, selector, ...rest) => {
		call ??= CFunction({ ptr: objc().msgSend, args: ["ptr", "ptr", ...args], returns });
		return call(receiver, sel(selector), ...rest) as Result;
	};
}

/** `id (id, SEL)` */
export const getObject = messageShape<[], Id>([], "ptr");
/** `id (id, SEL, id)` */
export const getObjectWith = messageShape<[Id], Id>(["ptr"], "ptr");
/** `void (id, SEL)` */
export const sendVoid = messageShape<[], void>([], "void");
/** `void (id, SEL, id)` */
export const sendObject = messageShape<[Id], void>(["ptr"], "void");
/** `void (id, SEL, BOOL)` */
export const sendBool = messageShape<[boolean], void>(["bool"], "void");
/** `void (id, SEL, NSInteger)` */
export const sendInteger = messageShape<[number], void>(["i64"], "void");
/** `NSInteger (id, SEL)` */
export const getInteger = messageShape<[], bigint>([], "i64");

/** `[NSString stringWithUTF8String:]` */
export function nsString(text: string): Id {
	return getObjectWith(cls("NSString"), "stringWithUTF8String:", cString(text));
}

const dataWithBytes = messageShape<[Pointer, number], Id>(["ptr", "u64"], "ptr");

/** `[NSData dataWithBytes:length:]`, which copies `bytes`. */
export function nsData(bytes: Uint8Array): Id {
	return dataWithBytes(cls("NSData"), "dataWithBytes:length:", ptr(bytes), bytes.byteLength);
}

/** `[[cls alloc] init]` */
export function create(className: string): Id {
	return getObject(getObject(cls(className), "alloc"), "init");
}

/** Runs `body` inside an autorelease pool, so the objects AppKit autoreleases there are freed. */
export function withAutoreleasePool<T>(body: () => T): T {
	const { symbols } = objc();
	const pool = symbols.objc_autoreleasePoolPush();
	try {
		return body();
	} finally {
		symbols.objc_autoreleasePoolPop(pool);
	}
}

/**
 * Registers an `NSObject` subclass whose methods are `JSCallback`s, and returns one instance. A
 * class name can be registered once per process, so the caller keeps the instance. The callbacks
 * are returned too, and must be kept alive as long as the class can be called.
 */
export function defineObject(
	className: string,
	methods: MethodDefinition[],
): { instance: Id; callbacks: JSCallback[] } {
	const { symbols } = objc();
	const definition = asId(symbols.objc_allocateClassPair(cls("NSObject"), cString(className), 0));
	if (!definition) throw new Error(`The Objective-C class ${className} is already defined`);
	const callbacks = methods.map(({ selector, types, args, returns, body }) => {
		const callback = new JSCallback(body as (...args: unknown[]) => unknown, {
			args: ["ptr", "ptr", ...args],
			returns,
		});
		symbols.class_addMethod(definition, sel(selector), callback.ptr, cString(types));
		return callback;
	});
	symbols.objc_registerClassPair(definition);
	return { instance: getObject(getObject(definition, "alloc"), "init"), callbacks };
}
