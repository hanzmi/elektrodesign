/**
 * Registr profesí (elektro, později slaboproud, rekuperace, voda).
 * Jádro zná jen obecné pojmy; profese se registrují zvenku a jádro je neimportuje.
 */
export interface DisciplineModule {
  /** Např. "electrical". */
  readonly id: string;
  /** i18n klíč názvu profese. */
  readonly titleKey: string;
  /** Typy prvků, vedení a rozdělovačů, které profese přidává. */
  readonly deviceKinds: readonly string[];
  readonly lineKinds: readonly string[];
  readonly distributorKinds: readonly string[];
}

export class DisciplineRegistry {
  readonly #modules = new Map<string, DisciplineModule>();

  register(module: DisciplineModule): void {
    if (this.#modules.has(module.id)) {
      throw new Error(`Profese ${module.id} je už zaregistrovaná.`);
    }
    this.#modules.set(module.id, module);
  }

  get(id: string): DisciplineModule | undefined {
    return this.#modules.get(id);
  }

  list(): DisciplineModule[] {
    return [...this.#modules.values()];
  }
}
