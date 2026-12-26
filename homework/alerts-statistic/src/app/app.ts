import { Component, inject, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatListModule, MatSelectionListChange } from '@angular/material/list';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { AlertHistory } from './alert-history';
import { QUESTIONS } from './questions';

@Component({
  imports: [MatButtonModule, MatListModule, MatProgressSpinnerModule],
  selector: 'app-root',
  styleUrl: './app.scss',
  templateUrl: './app.html',
})
export class App {
  protected readonly history = inject(AlertHistory);
  protected readonly questions = QUESTIONS;
  protected readonly selected = signal<string>(QUESTIONS[0]);

  constructor() {
    this.history.load();
  }

  protected select(change: MatSelectionListChange): void {
    this.selected.set(change.options[0].value as string);
  }
}
