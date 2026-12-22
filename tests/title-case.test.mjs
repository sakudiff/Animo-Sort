import assert from 'node:assert/strict';
import test from 'node:test';

import { displayTitle, toTitleCase } from '../assets/js/title-case.js';

test('title case capitalises words and keeps joining words lowercase after the first', () => {
  assert.equal(toTitleCase('BUSINESS RESEARCH'), 'Business Research');
  assert.equal(toTitleCase('INVESTMENT AND PORTFOLIO MANAGEMENT'), 'Investment and Portfolio Management');
  assert.equal(
    toTitleCase('APPLIED REGRESSION AND TIME SERIES ANALYSIS FOR FINANCIAL RESEARCH'),
    'Applied Regression and Time Series Analysis for Financial Research',
  );
  assert.equal(toTitleCase('THE ART OF WAR'), 'The Art of War');
  assert.equal(toTitleCase('A STUDY ON TAXES, WITH CASES BY AN EXPERT AT THE BAR'), 'A Study on Taxes, with Cases by an Expert at the Bar');
});

test('title case keeps known acronyms and short vowel-free abbreviations', () => {
  assert.equal(toTitleCase('NSTP CIVIC WELFARE TRAINING SERVICE'), 'NSTP Civic Welfare Training Service');
  assert.equal(toTitleCase('PE AND IT IN ICT'), 'PE and IT in ICT');
  assert.equal(toTitleCase('ROTC II'), 'ROTC II');
  assert.equal(toTitleCase('ACCOUNTING III AND IV'), 'Accounting III and IV');
  assert.equal(toTitleCase('LTS PART 1'), 'LTS Part 1');
  assert.equal(toTitleCase('PHYSICAL FITNESS (PATHFIT) - DANCE'), 'Physical Fitness (Pathfit) - Dance');
  assert.equal(toTitleCase('PRE-CALCULUS'), 'Pre-Calculus');
});

test('display title recases only all-caps text and leaves typed titles as typed', () => {
  assert.equal(displayTitle('BUSINESS RESEARCH'), 'Business Research');
  assert.equal(displayTitle('my own title'), 'my own title');
  assert.equal(displayTitle('Applied regression for FINANCE'), 'Applied regression for FINANCE');
  assert.equal(displayTitle(''), '');
  assert.equal(displayTitle(null), '');
  assert.equal(displayTitle('2025'), '2025');
});
