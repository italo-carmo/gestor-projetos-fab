import { IsBoolean, IsOptional, IsString, MaxLength } from 'class-validator';

export class ApproveCpcaPresidentRequestDto {
  @IsOptional()
  @IsBoolean()
  proceedWithExistingPresident?: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  coverageRevision?: string;
}
