import { inject, Injectable } from '@angular/core';
import { Router } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { BoardDesign, CustomBoardApi, ProjectsApi, ProjectSpec, StarterKind } from './api';
import { I18n } from './i18n';
import { EMPTY_BOARD, withMonitoringCode } from '../features/project/custom-board/custom-board-model';

/** What a new custom-board project is called, by starter. */
const NAMES: Record<StarterKind, string> = {
  industrial: 'Custom board',
  monitoring: 'Monitoring controller',
  maxbox: 'MAXBOX',
};

/**
 * Makes the projects a person starts by hand, and the ones a design becomes: a blank project to
 * fill with a development board and parts, a board to start from, or a board the AI designed.
 */
@Injectable({ providedIn: 'root' })
export class ProjectStarter {
  private readonly projects = inject(ProjectsApi);
  private readonly customBoards = inject(CustomBoardApi);
  private readonly router = inject(Router);
  private readonly i18n = inject(I18n);

  /** An empty project on a development board: the circuit opens, where the board and parts are chosen. */
  async blank(name = 'New project'): Promise<void> {
    const project = await firstValueFrom(
      this.projects.create({ name: this.i18n.t(name), description: '', visibility: 'private' }),
    );
    await this.router.navigate(['/projects', project.id, 'circuit']);
  }

  /** A project with an empty custom board: the person sets its outline and adds every block and part. */
  async emptyBoard(): Promise<void> {
    const project = await firstValueFrom(
      this.projects.create({ name: this.i18n.t('Custom PCB'), description: '', visibility: 'private' }),
    );
    const spec: ProjectSpec = { ...project.spec, custom_board: EMPTY_BOARD };
    await firstValueFrom(this.projects.update(project.id, { expected_revision: project.revision, spec }));
    await this.router.navigate(['/projects', project.id, 'circuit']);
  }

  /** A project holding a working custom board to start from. Boards for monitoring come with their code. */
  async customBoard(kind: StarterKind): Promise<void> {
    const [project, board] = await Promise.all([
      firstValueFrom(this.projects.create({ name: this.i18n.t(NAMES[kind]), description: '', visibility: 'private' })),
      firstValueFrom(this.customBoards.starter(kind)),
    ]);
    let spec: ProjectSpec = { ...project.spec, custom_board: board };
    if (kind !== 'industrial') spec = withMonitoringCode(spec, await firstValueFrom(this.customBoards.monitoringCode(board)));
    await firstValueFrom(this.projects.update(project.id, { expected_revision: project.revision, spec }));
    await this.router.navigate(['/projects', project.id, 'circuit']);
  }

  /** The project a board design becomes. Code is added when the board is a monitoring one; otherwise it starts without. */
  async fromDesign(design: BoardDesign): Promise<void> {
    const project = await firstValueFrom(
      this.projects.create({ name: design.name.slice(0, 120) || this.i18n.t('Custom board'), description: design.description, visibility: 'private' }),
    );
    let spec: ProjectSpec = {
      ...project.spec,
      custom_board: design.board,
      documentation: { notes: '', ...(project.spec.documentation ?? {}), assumptions: design.assumptions, warnings: design.catalogue_gaps },
    };
    try {
      spec = withMonitoringCode(spec, await firstValueFrom(this.customBoards.monitoringCode(design.board)));
    } catch {
      // Only an ESP32 board with sensors gets monitoring code: others start without code.
    }
    await firstValueFrom(this.projects.update(project.id, { expected_revision: project.revision, spec }));
    await this.router.navigate(['/projects', project.id, 'circuit']);
  }
}
