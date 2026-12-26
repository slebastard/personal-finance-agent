import { Module } from '@nestjs/common';
import { DataController } from './data.controller';
import { DataService } from './data.service';
import { DataRepository } from './data.repository';
import { ExportService } from './export.service';
import { ImportService } from './import.service';
import { PfaRunner } from './pfa-runner.service';
import { SyncService } from './sync.service';

@Module({
  controllers: [DataController],
  providers: [DataService, DataRepository, PfaRunner, ExportService, ImportService, SyncService],
  exports: [PfaRunner],
})
export class DataModule {}
