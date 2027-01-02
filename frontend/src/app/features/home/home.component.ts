import { ArrowIconComponent } from '../../core/arrow-icon.component';
import { Component } from '@angular/core';
import { NgIf } from '@angular/common';

@Component({
  selector: 'app-home',
  standalone: true,
  imports: [NgIf, ArrowIconComponent],
  templateUrl: './home.component.html',
  styleUrl: './home.component.scss',
  styles: [':host { display: block; }'],
})
export class HomeComponent {
  readonly year = new Date().getFullYear();
  contactMessage = '';
  contact(event: Event): void {
    event.preventDefault();
    this.contactMessage =
      'Kontakt forma još nije povezana s backendom. Molimo javite se putem navedene e-mail adrese.';
  }
}
