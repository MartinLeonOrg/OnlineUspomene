import { Component } from '@angular/core';
import { NgIf } from '@angular/common';

@Component({
  selector: 'app-home',
  standalone: true,
  imports: [NgIf],
  templateUrl: './home.component.html',
  styleUrl: './home.component.scss',
  styles: [':host { display: block; }'],
})
export class HomeComponent {
  contactMessage = '';
  contact(event: Event): void {
    event.preventDefault();
    this.contactMessage =
      'Kontakt forma još nije povezana s backendom. Molimo javite se putem navedene e-mail adrese.';
  }
}
