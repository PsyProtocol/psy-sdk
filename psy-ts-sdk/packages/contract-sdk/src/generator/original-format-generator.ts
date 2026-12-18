export class OriginalFormatContractGenerator {
    constructor(private contract: any) {}

    generate(): string {
        const imports = this.generateImports();
        const className = this.contract.name;
        const stateVariables = this.generateStateVariables();
        const functions = this.generateFunctions();
        const helpers = this.generateHelpers();
        const variablePositionsConstant = this.generateVariablePositionsConstant();
        const structDefinitions = this.generateStructDefinitions();

        return `${imports}
${structDefinitions}

export class ${className} {
  private _provider: IContractStateReader;
  private _signer?: ISigner;
  private _checkpointId: Felt;
  private _contractId: Felt;
  private _userId: Felt;
  private _merkleHelper: IMerkleProxyHelper;
  private _decoder: RecursiveDecoder;
  private _stateProxies: globalThis.Map<string, any> = new globalThis.Map();

  constructor(checkpointId: Felt, userId: Felt, contractId: Felt, signerOrProvider: ISigner | IContractStateReader) {
    this._checkpointId = checkpointId;
    this._userId = userId;
    this._contractId = contractId;
    
    // Handle both signer and provider inputs
    if ('getContractState' in signerOrProvider) {
      // It's a provider (IContractStateReader or IContractProvider)
      this._provider = signerOrProvider;
    } else if ('provider' in signerOrProvider) {
      // It's a signer
      this._signer = signerOrProvider;
      this._provider = signerOrProvider.provider;
    } else {
      throw new Error('Invalid signerOrProvider: must be either a Signer or Provider');
    }
    
    this._decoder = new RecursiveDecoder();
    
    // Initialize Merkle helper
    this._merkleHelper = this._createMerkleHelper();
    
    // Initialize state variables
    this._initializeStateVariables();
  }

  // Attach a signer to the contract
  attach(signer: ISigner): ${className} {
    const newContract = new ${className}(this._checkpointId, this._userId, this._contractId, signer);
    return newContract;
  }

  // Connect to a different provider
  connect(signerOrProvider: ISigner | IContractStateReader): ${className} {
    return new ${className}(this._checkpointId, this._userId, this._contractId, signerOrProvider);
  }

  // Update checkpoint in-place
  updateCheckpoint(newCheckpointId: Felt): void {
    this._checkpointId = newCheckpointId;
    // Recreate merkleHelper (getHashFelt closure captures _checkpointId)
    this._merkleHelper = this._createMerkleHelper();
    // Reinitialize state proxies
    this._stateProxies.clear();
    this._initializeStateVariables();
  }

  // Get a new contract instance with updated checkpoint (immutable pattern)
  withCheckpoint(newCheckpointId: Felt): ${className} {
    return new ${className}(
      newCheckpointId,
      this._userId,
      this._contractId,
      this._signer || this._provider
    );
  }

  // Automatically update to the latest checkpoint
  async updateToLatest(): Promise<void> {
    // First try the direct method on provider
    if (this._provider.getLatestCheckpointId) {
      const latestCheckpointId = await this._provider.getLatestCheckpointId();
      this.updateCheckpoint(latestCheckpointId);
      return;
    }

    // Fallback: try to access coordinatorEdgeRpcProvider if available
    if ((this._provider as any).coordinatorEdgeRpcProvider?.getLatestBlockState) {
      const latestState = await (this._provider as any).coordinatorEdgeRpcProvider.getLatestBlockState();
      this.updateCheckpoint(latestState.checkpoint_id);
      return;
    }

    throw new Error('Provider does not support getLatestCheckpointId(). Please use updateCheckpoint() with an explicit checkpoint ID.');
  }

  // Get the current checkpoint ID
  get checkpointId(): Felt {
    return this._checkpointId;
  }

  // Get the current signer
  get signer(): ISigner | undefined {
    return this._signer;
  }

  // Get the current provider
  get provider(): IContractStateReader {
    return this._provider;
  }

  // State Variables
${stateVariables}

  // Contract Functions  
${functions}

  // Helper Methods
${helpers}

  // Variable Positions
${variablePositionsConstant}
}`;
    }

    private generateImports(): string {
        return `// Auto-generated from ABI - Do not edit manually
import { RecursiveDecoder } from './decoder';
import { IContractStateReader } from '@psy-protocol/psy-sdk';
import { Felt, GHash, IContractProvider, ISigner, PsyFixedArray, u32 } from './types';
import { keccak256, toBeHex, zeroPadValue } from 'ethers';

import { createVariableProxy, IMerkleProxyHelper, wrapMerkleProxyHelperBasicSimplifier } from './proxy';
import { serializeStructFields, serializeArgs } from './runtime/serializer';
import type { InternalStruct } from './types/abi-format';

const abiStructs = new globalThis.Map<string, InternalStruct>(
  (${JSON.stringify(this.contract.structs)} as InternalStruct[]).map((s: InternalStruct): [string, InternalStruct] => [s.name, s])
);`;
    }

    private generateStateVariables(): string {
        return this.contract.user_variable_positions
            .map((varPos: any) => {
                const getterName = varPos.name;

                if (!varPos.children || varPos.children.length === 0) {
                    // Simple variable
                    const width = BigInt(varPos.nth_size);
                    const returnType = width === 4n ? "GHash" : width > 1n ? `PsyFixedArray<Felt, ${width}>` : "Felt";
                    return `  get ${getterName}(): Promise<${returnType}> {
    const proxy = this._stateProxies.get('${getterName}');
    return proxy;
  }`;
                } else {
                    // Complex variable (array/struct)
                    return `  get ${getterName}() {
    return this._stateProxies.get('${getterName}');
  }`;
                }
            })
            .join("\n\n");
    }

    private generateFunctions(): string {
        if (!this.contract.functions || this.contract.functions.length === 0) {
            return "  // No functions defined";
        }

        return this.contract.functions
            .map((fn: any) => {
                const params = this.generateFunctionParams(fn);
                const hasReturn = fn.return_size > 0;
                const returnType = hasReturn ? "Promise<any>" : "Promise<void>";
        
                const argNames = this.getFunctionArgNames(fn);
                const serializeCode = `const $args = serializeArgs([${argNames.join(", ")}], ${JSON.stringify(fn.field_flat_paths)}, abiStructs);`;
                const numericOutputs = fn.return_type_flat_paths.every(field => field.type === "Felt" || field.type === "u32");
                let decodeCode = "";
                if (hasReturn) {
                    // Numeric-only generated methods historically returned a flat felt array.
                    decodeCode = numericOutputs
                        ? "\n    return this._decoder.decodeReturnValue($result);"
                        : `\n    return this._decoder.decodeReturnType(Array.isArray($result) ? $result : [$result], ${JSON.stringify(fn.return_type_flat_paths)}, abiStructs);`;
                }

                const isView = this.isViewFunction(fn);
                const dispatchCode = isView
                    ? `const $result = await (this._provider as IContractProvider).callViewFunction(\n      this._contractId,\n      '${fn.name}',\n      $args,\n      this._signer.publicKey\n    );`
                    : `const $result = await (this._provider as IContractProvider).sendTransaction(\n      this._contractId,\n      '${fn.name}',\n      $args,\n      this._signer.publicKey\n    );`;

                return `  async ${fn.name}(${params}): ${returnType} {
    if (!this._signer) {
      throw new Error('Signer required for ${isView ? "view" : "state-changing"} functions. Use contract.attach(signer)');
    }
    ${serializeCode}
    ${dispatchCode}${decodeCode}
  }`
            })
            .join("\n\n");
    }

    private isViewFunction(fn: any): boolean {
        if (fn.state_mutability !== undefined) {
            return fn.state_mutability === "view";
        }
        // No heuristic fallback — all ABI producers must emit explicit state_mutability.
        // If missing, default to false (requires signer, safe default).
        return false;
    }

    private generateFunctionParams(fn: any): string {
        if (!fn.field_flat_paths || fn.field_flat_paths.length === 0) {
            return "";
        }

        return fn.field_flat_paths
            .map((field: any, index: number) => {
                const paramName = this.parameterName(field, index);
                const tsType = this.getTypeScriptType(field.type);
                return `${paramName}: ${tsType}`;
            })
            .join(", ");
    }
  
  private getTypeScriptType(type: any): string {
    if (typeof type === 'string') {
      // Handle basic types and struct references
      switch (type) {
        case 'Felt':
        case 'felt':
        case 'u32':
          return 'Felt';
        case 'ContractHashMap':
        case 'Map':
        case 'NamespacedMap':
          return 'unknown';
        case 'Hash':
          return 'GHash';
        case 'U64':
          return 'Felt | PsyFixedArray<Felt, 2>';
        case 'U128':
          return 'Felt | PsyFixedArray<Felt, 4>';
        case 'U256':
          return 'Felt | PsyFixedArray<Felt, 8>';
        case 'Bool':
        case 'bool':
          return 'boolean';
        default:
          // Assume it's a struct reference
          return type;
      }
    } else if (typeof type === 'object' && type.type === 'Array') {
      const innerType = this.getTypeScriptType(type.inner_type);
      // For fixed size arrays, use the PsyFixedArray type
      return `PsyFixedArray<${innerType}, ${type.length}>`;
    }
    
    // Default fallback
    return 'Felt';
  }

    private parameterName(field: any, index: number): string {
        const name = field.path[0] || "value";
        return ["serializeArgs", "abiStructs", "Array"].includes(name) ? `$param${index}` : name;
    }

    private getFunctionArgNames(fn: any): string[] {
        if (!fn.field_flat_paths || fn.field_flat_paths.length === 0) {
            return [];
        }

        return fn.field_flat_paths.map((field: any, index: number) => this.parameterName(field, index));
    }

    private generateHelpers(): string {
        return `  private _createMerkleHelper(): IMerkleProxyHelper {
    const baseHelper: IMerkleProxyHelper = {
      add: (a: any, b: any) => BigInt(a) + BigInt(b),
      mul: (a: any, b: any) => BigInt(a) * BigInt(b),
      simplify: (x: any) => {
        if (typeof x === 'bigint') return x;
        if (typeof x === 'number') return BigInt(x);
        if (typeof x === 'string' && /^\\d+$/.test(x)) return BigInt(x);
        return x;
      },
      getHashFelt: async (index: any) => {
        // IMPORTANT: Pass the raw offset to the provider
        // The provider will convert offset -> slot
        const offset = this._calculateOffset(index);
        const data = await this._provider.getContractState(
          this._checkpointId,
          this._contractId,
          this._userId,
          [offset]  // Pass offset, not slot!
        );
        return data[0] || BigInt(0);
      },
      setHashFelt: async (index: any, value: any) => {
        throw new Error('Direct state writes not supported');
      },
      resolveFelt: (value: any) => BigInt(value)
    };
    
    return wrapMerkleProxyHelperBasicSimplifier(baseHelper);
  }

  private _calculateOffset(index: any): Felt {
    // This returns the raw offset without any conversion
    if (typeof index === 'bigint') return index;
    if (typeof index === 'number') return BigInt(index);
    if (typeof index === 'object' && index.base !== undefined && index.key !== undefined) {
      return this._keccak256(index.key, index.base);
    }
    return BigInt(index);
  }

  private _keccak256(key: Felt, base: Felt): Felt {
    const keyBytes = zeroPadValue(toBeHex(key), 32);
    const baseBytes = zeroPadValue(toBeHex(base), 32);
    const encoded = keyBytes + baseBytes.slice(2); // Remove '0x' from second value
    return BigInt(keccak256(encoded));
  }

  private _initializeStateVariables(): void {
    const variablePositions = this._getVariablePositions();
    
    variablePositions.forEach((varPos: any) => {
      // Don't pass the offset as baseIndex - let createVariableProxy handle it
      const proxy = createVariableProxy(this._merkleHelper, varPos, BigInt(0));
      this._stateProxies.set(varPos.name, proxy);
    });
  }`;
    }

    private generateVariablePositionsConstant(): string {
        const positions = this.contract.user_variable_positions;

        return `  private _getVariablePositions() {
    return ${JSON.stringify(
        positions,
        (key, value) => {
            // Convert numeric values to bigint literals
            if (key === "offset" || key === "array_length" || key === "nth_size") {
                return value.toString() + "n";
            }
            return value;
        },
        2
    ).replace(/"(\d+)n"/g, "$1n")}; // Convert back to bigint literals
  }`;
  }

  private generateStructDefinitions(): string {
    let structDefinitions = '';
    const structs = this.contract.structs;

    for (const struct of structs) {
      if (!struct.is_contract) {
        if (structDefinitions) {
          structDefinitions += '\n\n';
        }
        structDefinitions += this.generateStructDefinition(struct);
      }
    }

    return structDefinitions;
  }

  private generateStructDefinition(struct: any): string {
  const structName = struct.name;

  const fieldDefinitions = struct.fields
    .map((field: any) => {
      const fieldName = field.name;
      const fieldType = this.getTypeScriptType(field.type);
      return `  ${fieldName}: ${fieldType};`;
    })
    .join('\n');

  const constructorParams = struct.fields
    .map((field: any) => `${field.name}: ${this.getTypeScriptType(field.type)}`)
    .join(', ');
  const constructorAssignments = struct.fields
    .map((field: any) => `this.${field.name} = ${field.name};`)
    .join('\n    ');
  const constructor = `
  constructor(${constructorParams}) {
    ${constructorAssignments}
  }`;

  const toFeltsMethod = `
  toFelts(): Felt[] {
    return serializeStructFields(this, abiStructs.get(${JSON.stringify(structName)})!, abiStructs, ${JSON.stringify(structName)});
  }`;

  return `export class ${structName} {
${fieldDefinitions}
${constructor}
${toFeltsMethod}
}`;
}

}
