import type {
    AbiInput,
    AbiMethod,
    AbiParam,
    AbiStateField,
    AbiStructField,
    AbiStructType,
    ArrayType,
    FieldPath,
    InternalContract,
    InternalFunction,
    InternalStruct,
    MapKind,
    TypeDefinition,
    TypeRef,
    VariablePosition,
} from "../types/abi-format";

const mapNames: Record<MapKind, string> = {
    contract_hash_map: "ContractHashMap",
    map: "Map",
    namespaced_map: "NamespacedMap",
};

function typeName(ref: TypeRef, includeMapArgs = false): string {
    switch (ref.kind) {
        case "primitive":
            return ref.name === "U32" ? "u32" : ref.name;
        case "struct":
            return ref.name;
        case "array":
            return `${typeName(ref.item, includeMapArgs)}[]`;
        case "map": {
            const name = mapNames[ref.map_kind];
            return includeMapArgs
                ? `${name}<${typeName(ref.key, true)}, ${typeName(ref.value, true)}, ${ref.capacity}>`
                : name;
        }
    }
}

function fieldType(ref: TypeRef): string | ArrayType {
    return ref.kind === "array"
        ? { type: "Array", inner_type: fieldType(ref.item), length: ref.length }
        : typeName(ref);
}

function depth(positions: VariablePosition[]): number {
    return positions.reduce((max, p) => Math.max(max, 1 + depth(p.children)), -1);
}

export class AbiConverter {
    convert(abi: AbiInput): { version: string; contracts: InternalContract[]; types: TypeDefinition[] } {
        const contract = new ContractLayoutBuilder(abi).build();
        return { version: abi.schema_version, contracts: [contract], types: contract.types };
    }
}

// IDs are local to one ABI. Keep the registration order stable for existing bindings.
class ContractLayoutBuilder {
    private readonly ids = new Map<string, number>();
    private readonly structs = new Map<string, AbiStructType>();
    private nextId = 0;

    constructor(private readonly abi: AbiInput) {
        for (const name of ["Felt", "Bool", "u32", "Hash", "Address", "U64", "U128", "U256"]) this.register(name);
        for (const struct of abi.types) {
            this.register(struct.name);
            this.structs.set(struct.name, struct);
        }
        for (const struct of abi.types) {
            for (const field of struct.fields) this.registerArrays(field.type);
        }
        for (const field of abi.contract.state) this.registerArrays(field.type);
        for (const method of abi.contract.methods) {
            for (const param of [...method.inputs, ...method.outputs]) this.registerArrays(param.type);
        }
    }

    private register(name: string): number {
        if (!this.ids.has(name)) this.ids.set(name, this.nextId++);
        return this.ids.get(name)!;
    }

    private registerArrays(ref: TypeRef): void {
        if (ref.kind === "array") {
            if (ref.item.kind === "primitive" || ref.item.kind === "struct") this.register(typeName(ref.item));
            this.register(typeName(ref));
            this.registerArrays(ref.item);
        } else if (ref.kind === "map") {
            this.registerArrays(ref.key);
            this.registerArrays(ref.value);
        }
    }

    private id(name: string): number {
        const id = this.ids.get(name);
        if (id === undefined) throw new Error(`Unknown type: ${name}`);
        return id;
    }

    build(): InternalContract {
        const { contract, types } = this.abi;
        const positions = contract.state.map((field) => this.position(field));
        const functions = contract.methods.map((method) => this.method(method));
        const structs = types
            .filter((s) => s.felt_size !== 0 || s.fields.length !== 0 || !Object.values(mapNames).includes(s.name))
            .map((s) => this.struct(s));
        return {
            name: contract.name,
            user_variable_positions: positions,
            user_variables_size: contract.state.reduce((sum, field) => sum + field.felt_size, 0),
            user_variables_depth: Math.max(0, depth(positions)),
            global_variable_positions: [],
            global_variables_size: 0,
            global_variables_depth: 0,
            functions,
            types: Array.from(this.ids, ([typeName, typeId]) => ({ typeName, typeId })),
            structs,
        };
    }

    private position(field: AbiStateField | AbiStructField): VariablePosition {
        // The compiler supplies absolute state offsets and parent-relative struct offsets.
        const offset = BigInt("offset" in field ? field.offset : field.offset_within_parent);
        return this.layout(field.type, field.name, offset, field.felt_size);
    }

    private layout(ref: TypeRef, name: string, offset: number | bigint, size: number): VariablePosition {
        if (ref.kind === "array") {
            const item = this.layout(ref.item, "[]", 0, ref.item_felt_size);
            // The parent supplies the stride. A nested array keeps its own length and stride.
            if (ref.item.kind !== "array") item.array_length = ref.length;
            return {
                name,
                offset,
                array_length: ref.length,
                nth_size: BigInt(ref.item_felt_size),
                typeId: this.id(typeName(ref)),
                children: [item],
            };
        }
        if (ref.kind === "map") {
            // Opaque storage regions have distinct IDs and no inline fields.
            return { name, offset, array_length: 1, nth_size: 0, typeId: this.nextId++, children: [] };
        }
        const struct = ref.kind === "struct" ? this.structs.get(ref.name) : undefined;
        if (ref.kind === "struct" && !struct) throw new Error(`Unknown struct type in state: ${ref.name}`);
        return {
            name,
            offset,
            array_length: 1,
            nth_size: BigInt(struct?.felt_size ?? size),
            typeId: this.id(typeName(ref)),
            children: struct?.fields.map((field) => this.position(field)) ?? [],
        };
    }

    private method(method: AbiMethod): InternalFunction {
        const path = ({ name, type }: AbiParam): FieldPath => ({
            path: [name],
            typeId: this.id(typeName(type, true)),
            type: fieldType(type),
        });
        return {
            name: method.name,
            field_flat_paths: method.inputs.map(path),
            fields_size: method.input_felt_count,
            return_size: method.output_felt_count,
            return_type_flat_paths: method.outputs.map(path),
            method_id: method.method_id,
            state_mutability: method.state_mutability,
        };
    }

    private struct(struct: AbiStructType): InternalStruct {
        return {
            name: struct.name,
            fields: struct.fields.map(({ name, type, felt_size }) => ({
                name,
                typeId: this.register(typeName(type, true)),
                type: fieldType(type),
                felt_size,
            })),
        };
    }
}
